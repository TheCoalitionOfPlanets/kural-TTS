import * as ort from 'onnxruntime-web/webgpu';
import {generateMadhanPhrase,istft,MadhanAudioRangeError,madhanDimensionOverrides,madhanModelFiles,prepareMadhanGpu,prepareMadhanInput,splitMadhanText,swaySchedule,verifyMadhanAsset,type MadhanAsset,type MadhanConditioning,type MadhanManifest} from './madhan';
import {LatestJobQueue} from './latest-job';
import {planText} from './text';
import {madhanSource} from './madhan-source.mjs';
import type {EngineInfo,GenerateRequest,WorkerReply} from './types';

declare const __MADHAN_PREVIEW__:unknown;
const modelSource=madhanSource(typeof __MADHAN_PREVIEW__==='undefined'?undefined:__MADHAN_PREVIEW__);
const {model:REPO,revision:REVISION,baseUrl:BASE}=modelSource;
const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};
const send=(data:WorkerReply)=>scope.postMessage(data);
const delay=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
let loading:Promise<void>|undefined,step:ort.InferenceSession,encoder:ort.InferenceSession|undefined,decoder:ort.InferenceSession,conditioning:MadhanConditioning,manifest:MadhanManifest,info:EngineInfo;
let stepBytes:ArrayBuffer|undefined,stepInputs:readonly ort.InferenceSession.ValueMetadata[]=[],stepFrames=-1;
const sessionOptions:ort.InferenceSession.SessionOptions={executionProviders:['webgpu'],graphOptimizationLevel:'all'};
let deviceLost=false;

async function download(name:string,expected:MadhanAsset,onProgress:(received:number)=>void):Promise<{data:ArrayBuffer;cached:boolean}>{
  const url=BASE+name;let cache:Cache|undefined;
  try{
    cache=await caches.open('kural-madhan-'+REVISION);
    const hit=await cache.match(url);
    if(hit){
      const data=await hit.arrayBuffer();
      try{await verifyMadhanAsset(data,expected);onProgress(data.byteLength);return {data,cached:true};}
      catch{await cache.delete(url);}
    }
  }catch{/* Disabled storage does not prevent inference. */}
  const response=await fetch(url);
  if(!response.ok)throw new Error('Madhan’s model download failed. Please retry.');
  const bytes=new Uint8Array(expected.bytes),reader=response.body?.getReader();let received=0;
  if(!reader)throw new Error('This browser cannot download Madhan’s voice. Try a current Chrome or Edge browser.');
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      if(received+value.length>bytes.length)throw new Error('Madhan’s model download has an invalid size.');
      bytes.set(value,received);received+=value.length;onProgress(received);
    }
  }catch(error){await reader.cancel();throw error;}
  if(received!==bytes.length)throw new Error('Madhan’s model download is incomplete. Please retry.');
  await verifyMadhanAsset(bytes.buffer,expected);
  try{await cache?.put(url,new Response(bytes));}catch{/* Large assets can exceed the available cache quota. */}
  return {data:bytes.buffer,cached:false};
}

async function initialize(){
  const started=performance.now();
  const gpu=(navigator as Navigator&{gpu?:Parameters<typeof prepareMadhanGpu>[0]}).gpu;
  const adapter=await prepareMadhanGpu(gpu);
  ort.env.webgpu.adapter=adapter;
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  send({type:'loading',progress:1,message:'Loading Madhan’s voice information…'});
  const response=await fetch(BASE+'manifest.json');
  if(!response.ok)throw new Error('Madhan’s voice files could not be reached. Please retry.');
  const manifestBytes=await response.arrayBuffer();
  if(modelSource.manifest)await verifyMadhanAsset(manifestBytes,modelSource.manifest);
  manifest=JSON.parse(new TextDecoder().decode(manifestBytes)) as MadhanManifest;
  const names=madhanModelFiles(manifest);
  const total=names.reduce((sum,name)=>sum+manifest.files[name].bytes,0),progress=new Map<string,number>();let lastProgress=-1;
  const asset=async(name:string)=>download(name,manifest.files[name],received=>{
    progress.set(name,received);
    const percent=Math.max(lastProgress,Math.round(2+78*[...progress.values()].reduce((a,b)=>a+b,0)/total));
    if(percent!==lastProgress){lastProgress=percent;send({type:'loading',progress:percent,message:`Downloading Madhan · ${(total/1e9).toFixed(2)} GB on first visit`});}
  });
  const reference=await asset('conditioning.json');
  conditioning=JSON.parse(new TextDecoder().decode(reference.data)) as MadhanConditioning;
  if(!Number.isSafeInteger(conditioning.audioFrames)||conditioning.audioFrames<1||conditioning.audioFrames>=manifest.maxFrames||conditioning.mel.length!==conditioning.audioFrames+1||conditioning.mel.some(row=>row.length!==100||row.some(v=>!Number.isFinite(v)))||!Number.isFinite(conditioning.rmsScale)||conditioning.rmsScale<=0||conditioning.rmsScale>1||!conditioning.text||!conditioning.vocab)throw new Error('Invalid Madhan reference conditioning.');
  const created:ort.InferenceSession[]=[];
  try{
    const encodedModel=manifest.encoder?await asset(manifest.encoder):undefined;
    if(encodedModel){encoder=await ort.InferenceSession.create(encodedModel.data,sessionOptions);created.push(encoder);}
    const model=await asset('diffusion.onnx');
    lastProgress=82;send({type:'loading',progress:82,message:'Starting Madhan on your GPU…'});
    step=await ort.InferenceSession.create(model.data,sessionOptions);created.push(step);stepInputs=step.inputMetadata;
    const vocoder=await asset('vocoder.onnx');
    decoder=await ort.InferenceSession.create(vocoder.data,sessionOptions);created.push(decoder);
    const device=await ort.env.webgpu.device as {lost:Promise<unknown>};
    void device.lost.then(()=>{deviceLost=true;});
    if(manifest.specializeShapes)stepBytes=model.data;
    info={model:REPO,revision:REVISION,provider:'WebGPU + WebAssembly',requestedProvider:'webgpu',threads:1,sampleRate:24000,loadMs:performance.now()-started,cached:model.cached&&vocoder.cached&&reference.cached&&(!encodedModel||encodedModel.cached),warmed:false,gpu:{vendor:adapter.info.vendor,architecture:adapter.info.architecture,isFallbackAdapter:adapter.info.isFallbackAdapter,features:[...adapter.features]}};
    send({type:'ready',info});
  }catch(error){stepBytes=undefined;await Promise.allSettled(created.map(session=>session.release()));throw error;}
}

function noise(length:number):Float32Array{
  const output=new Float32Array(length);
  for(let i=0;i<length;i+=2){
    const radius=Math.sqrt(-2*Math.log(Math.max(Number.MIN_VALUE,Math.random()))),angle=2*Math.PI*Math.random();
    output[i]=radius*Math.cos(angle);if(i+1<length)output[i+1]=radius*Math.sin(angle);
  }
  return output;
}

async function infer(text:string,speed:number,isCurrent:()=>boolean):Promise<Float32Array|null>{
  if(deviceLost)throw new Error('Madhan’s GPU connection was lost. Choose the voice again to retry.');
  const {frames,tokens}=prepareMadhanInput(text,speed,conditioning,manifest.maxFrames);
  const reference=Float32Array.from(conditioning.mel.flat()),cond=new Float32Array(frames*100);cond.set(reference);
  const feeds:Record<string,ort.Tensor>={cond:new ort.Tensor('float32',cond,[1,frames,100]),text:new ort.Tensor('int64',tokens,[1,frames]),time:new ort.Tensor('float32',new Float32Array(1),[1])};
  if(manifest.frozenSchedule)feeds.step_index=new ort.Tensor('int64',new BigInt64Array(1),[]);
  let cached:ort.InferenceSession.ReturnType|undefined;
  const select=(session:ort.InferenceSession,values:Record<string,ort.Tensor>)=>Object.fromEntries(session.inputNames.map(name=>[name,values[name]]));
  const times=swaySchedule();let x=noise(frames*100);
  try{
    if(encoder)cached=await encoder.run(select(encoder,feeds));
    if(manifest.specializeShapes&&stepFrames!==frames){
      if(!isCurrent())return null;
      const shapes=Object.fromEntries(Object.entries({...feeds,...cached}).map(([name,value])=>[name,value.dims]));shapes.x=[1,frames,100];
      const overrides=madhanDimensionOverrides(stepInputs,shapes);
      const next=await ort.InferenceSession.create(stepBytes!,{...sessionOptions,freeDimensionOverrides:overrides}),previous=step;
      step=next;stepFrames=frames;await previous.release();
    }
    for(let i=0;i<32;i++){
      if(!isCurrent())return null;
      (feeds.time.data as Float32Array)[0]=times[i];
      if(feeds.step_index)(feeds.step_index.data as BigInt64Array)[0]=BigInt(i);
      const input=new ort.Tensor('float32',x,[1,frames,100]);let result:ort.InferenceSession.ReturnType|undefined;
      try{
        result=await step.run(select(step,{...feeds,...cached,x:input}));
        const velocity=result.velocity.data as Float32Array,dt=times[i+1]-times[i];
        for(let j=0;j<x.length;j++)x[j]+=velocity[j]*dt;
      }finally{input.dispose();if(result)for(const value of Object.values(result))value.dispose();}
      await delay();
    }
    if(!isCurrent())return null;
    // F5 restores the reference frames before slicing at floor(reference samples / hop).
    x.set(reference);
    const generated=frames-conditioning.audioFrames,mel=new Float32Array(100*generated);
    for(let frame=0;frame<generated;frame++)for(let band=0;band<100;band++)mel[band*generated+frame]=x[(frame+conditioning.audioFrames)*100+band];
    const input=new ort.Tensor('float32',mel,[1,100,generated]);let result:ort.InferenceSession.ReturnType|undefined;
    try{
      result=await decoder.run({mel:input});if(!isCurrent())return null;
      const pcm=istft(result.spectrum.data as Float32Array,generated);let peak=0;
      for(let i=0;i<pcm.length;i++){pcm[i]*=conditioning.rmsScale;peak=Math.max(peak,Math.abs(pcm[i]));}
      if(!Number.isFinite(peak)||peak<.001)throw new Error('Madhan returned invalid or silent audio. Try another sentence.');
      if(peak>1)throw new MadhanAudioRangeError();
      return pcm;
    }finally{input.dispose();if(result)for(const value of Object.values(result))value.dispose();}
  }finally{for(const value of Object.values(feeds))value.dispose();if(cached)for(const value of Object.values(cached))value.dispose();x=new Float32Array(0);}
}

const jobs=new LatestJobQueue<GenerateRequest>(async(message,isCurrent)=>{
  if(!loading)throw new Error('Madhan is not loaded.');await loading;if(!isCurrent())return;
  const started=performance.now(),plan=planText(message.text,'enhanced',message.continuation),pieces:Float32Array[]=[];
  const phrases=plan.phrases.flatMap(phrase=>splitMadhanText(phrase.text,message.speed,conditioning,manifest.maxFrames));
  let rangeRetries=0;
  for(let i=0;i<phrases.length;i++){
    const result=manifest.maxRangeRetries===2?await generateMadhanPhrase(()=>infer(phrases[i],message.speed,isCurrent),isCurrent):{pcm:await infer(phrases[i],message.speed,isCurrent),rangeRetries:0};rangeRetries+=result.rangeRetries;
    const pcm=result.pcm;if(!pcm||!isCurrent())return;
    pieces.push(pcm);const chunk=pcm.slice();scope.postMessage({type:'chunk',job:message.job,chunk,index:i,count:phrases.length},[chunk.buffer]);
  }
  if(!isCurrent())return;
  info.warmed=true;
  const pcm=new Float32Array(pieces.reduce((sum,part)=>sum+part.length,0));let offset=0;
  for(const piece of pieces){pcm.set(piece,offset);offset+=piece.length;}
  const timings=message.measure?{planMs:0,phonemizeMs:0,tensorMs:0,inferenceMs:performance.now()-started,shapeMs:0,assemblyMs:0,rangeRetries}:undefined;
  scope.postMessage({type:'complete',job:message.job,pcm,provider:info.provider,timings},[pcm.buffer]);
},(error,message)=>send({type:'error',job:message.job,message:error instanceof Error?error.message:'Madhan could not generate speech.'}));

scope.onmessage=async({data})=>{
  try{
    if(data.type==='load'){loading??=initialize();await loading;}
    if(data.type==='generate')jobs.submit(data);
    if(data.type==='cancel')jobs.cancel(data.job);
  }catch(error){send({type:'error',message:error instanceof Error?error.message:'Madhan could not load. Please retry.'});}
};

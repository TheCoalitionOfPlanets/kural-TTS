import * as ort from 'onnxruntime-web/wasm';
import { phonemize } from 'phonemizer';
import {createSpeechInputs, MODEL, REVISION} from './speech-inputs';
import { planText } from './text';
import { shapePhrase } from './prosody';
import { LatestJobQueue } from './latest-job';
import { selectWasmThreads } from './runtime';
import type { EngineInfo, GenerateRequest, GenerationTimings, WorkerReply } from './types';

const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};


const BASE=`https://huggingface.co/${MODEL}/resolve/${REVISION}/`;
const SR=24000;

let session:ort.InferenceSession; let prepareInputs:ReturnType<typeof createSpeechInputs>; let loading:Promise<void>|undefined;


const send=(data:WorkerReply)=>scope.postMessage(data);
const delay=()=>new Promise<void>(resolve=>setTimeout(resolve,0));

async function download(filename:string,size:number,onProgress:(fraction:number)=>void):Promise<{data:ArrayBuffer;cached:boolean}> {
  const url=BASE+filename;
  let cache:Cache|undefined;
  try {cache=await caches.open('kitten-voice-lab-'+REVISION);const hit=await cache.match(url);if(hit){onProgress(1);return {data:await hit.arrayBuffer(),cached:true};}}catch{/* Browser storage may be disabled. Downloading still works. */}
  const response=await fetch(url,{signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw new Error(`Model download failed (${response.status}). Check your connection and retry.`);
  const total=Number(response.headers.get('content-length'))||size;
  const reader=response.body?.getReader();
  let data:ArrayBuffer;
  if(!reader)data=await response.arrayBuffer();
  else {const buffers:Uint8Array[]=[];let received=0;while(true){const {done,value}=await reader.read();if(done)break;buffers.push(value);received+=value.length;onProgress(Math.min(received/total,1));}const result=new Uint8Array(received);let offset=0;for(const b of buffers){result.set(b,offset);offset+=b.length;}data=result.buffer;}
  if(cache)try{await cache.put(url,new Response(data.slice(0),{headers:{'Content-Type':'application/octet-stream'}}));}catch{/* Quota errors should not prevent synthesis. */}
  return {data,cached:false};
}

async function infer(text:string,voice:string,speed=1,timings?:GenerationTimings):Promise<Float32Array> {
  const prepared=await prepareInputs(text,voice,speed,!!timings);
  const {inputs}=prepared;
  const feeds={input_ids:new ort.Tensor('int64',inputs.input_ids.data,inputs.input_ids.dims),style:new ort.Tensor('float32',inputs.style.data,inputs.style.dims),speed:new ort.Tensor('float32',inputs.speed.data,inputs.speed.dims)};
  const started=timings?performance.now():0;
  let outputs:ort.InferenceSession.OnnxValueMapType|undefined;
  try{
    outputs=await session.run(feeds);
    if(timings){timings.phonemizeMs+=prepared.phonemizeMs;timings.tensorMs+=prepared.tensorMs;timings.inferenceMs+=performance.now()-started;}
    return (outputs[session.outputNames[0]].data as Float32Array).slice();
  }finally{
    if(outputs)for(const tensor of Object.values(outputs))tensor.dispose();
    for(const tensor of Object.values(feeds))tensor.dispose();
  }
}
async function initialize(requestedThreads?:number,allowSpinning=true):Promise<void>{
  const start=performance.now();let mp=0,vp=0;
  const progress=()=>send({type:'loading',progress:Math.round(mp*80+vp*8),message:'Downloading Nano model · about 60 MB on first visit'});
  send({type:'loading',progress:0,message:'Checking your browser’s model cache…'});
  const [model,archive]=await Promise.all([download('kitten_tts_nano_v0_8.onnx',56767095,p=>{mp=p;progress();}),download('voices.npz',3278902,p=>{vp=p;progress();}),phonemize('Ready.','en-us')]);
  send({type:'loading',progress:89,message:'Preparing eight voices…'});prepareInputs=createSpeechInputs(archive.data);
  const threads=selectWasmThreads({isolated:self.crossOriginIsolated,sharedMemory:typeof SharedArrayBuffer!=='undefined',hardwareConcurrency:navigator.hardwareConcurrency,requested:requestedThreads});
  ort.env.wasm.numThreads=threads;ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  send({type:'loading',progress:92,message:'Starting the on-device speech engine…'});
  session=await ort.InferenceSession.create(model.data,{executionProviders:['wasm'],graphOptimizationLevel:'all',extra:{session:{intra_op:{allow_spinning:allowSpinning?'1':'0'}}}});
  send({type:'loading',progress:97,message:'Getting your voice ready…'});
  await infer('Ready.','Jasper');
  const info:EngineInfo={model:MODEL,revision:REVISION,provider:'WebAssembly CPU',threads:ort.env.wasm.numThreads,sampleRate:SR,loadMs:performance.now()-start,cached:model.cached&&archive.cached,warmed:true,isolated:self.crossOriginIsolated};
  send({type:'ready',info});
}
async function generate(message:GenerateRequest,isCurrent:()=>boolean){
    if(!Number.isFinite(message.speed)||message.speed<.5||message.speed>2)throw new Error('Choose a speed between 0.5x and 2x.');
    const timings:GenerationTimings|undefined=message.measure?{planMs:0,phonemizeMs:0,tensorMs:0,inferenceMs:0,shapeMs:0,assemblyMs:0}:undefined;
    const planStart=timings?performance.now():0;
    const plan=planText(message.text,'enhanced',message.continuation);const pieces:Float32Array[]=[];
    if(timings)timings.planMs=performance.now()-planStart;
    for(let i=0;i<plan.chunks.length;i++){
      if(!isCurrent())return;
      const phrase=plan.phrases[i];
      const raw=await infer(phrase.text,message.voice,message.speed,timings);
      // WASM can occupy this worker during a phrase. Process queued edits before publishing it.
      await delay();
      if(!isCurrent())return;
      const shapeStart=timings?performance.now():0;
      const pcm=shapePhrase(raw,phrase.boundary,message.speed,!message.continuation&&i===plan.phrases.length-1);pieces.push(pcm);
      if(timings)timings.shapeMs+=performance.now()-shapeStart;
      const chunk=pcm.slice();scope.postMessage({type:'chunk',job:message.job,chunk,index:i,count:plan.chunks.length},[chunk.buffer]);
      await delay();
    }
    if(!isCurrent())return;
    const assemblyStart=timings?performance.now():0;
    const length=pieces.reduce((n,a)=>n+a.length,0);const joined=new Float32Array(length);let offset=0;
    for(const piece of pieces){joined.set(piece,offset);offset+=piece.length;}
    if(timings)timings.assemblyMs=performance.now()-assemblyStart;
    scope.postMessage({type:'complete',job:message.job,pcm:joined,timings},[joined.buffer]);
}
const jobs=new LatestJobQueue<GenerateRequest>(async(message,isCurrent)=>{
  if(!loading)throw new Error('The engine is not loaded.');
  await loading;
  if(isCurrent())await generate(message,isCurrent);
},(error,message)=>send({type:'error',job:message.job,message:error instanceof Error?error.message:String(error)}));
scope.onmessage=async(event)=>{
  try{
    if(event.data.type==='load'){loading??=initialize(event.data.threads,event.data.allowSpinning);await loading;}
    if(event.data.type==='generate')jobs.submit(event.data);
    if(event.data.type==='cancel')jobs.cancel(event.data.job);
  }catch(error){send({type:'error',message:error instanceof Error?error.message:String(error)});}
};

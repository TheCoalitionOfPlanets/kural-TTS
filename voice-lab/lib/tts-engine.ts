import type * as Ort from 'onnxruntime-web';
import { phonemize } from 'phonemizer';
import {createSpeechInputs, MODEL, REVISION} from './speech-inputs';
import { planText } from './text';
import { shapePhrase } from './prosody';
import { LatestJobQueue } from './latest-job';
import { selectWasmThreads } from './runtime';
import type { EngineInfo, GenerateRequest, GenerationTimings, WorkerReply } from './types';

/** Both workers share the exact model, text preparation and audio shaping path. */
export function startSpeechWorker(ort:typeof Ort,requestedProvider:'wasm'|'webgpu') {
  const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};


  const BASE=`https://huggingface.co/${MODEL}/resolve/${REVISION}/`;
  const SR=24000;

  let session:Ort.InferenceSession; let prepareInputs:ReturnType<typeof createSpeechInputs>; let loading:Promise<void>|undefined;
  let modelData:ArrayBuffer;let provider:'wasm'|'webgpu'=requestedProvider;let allowFallback=true;let allowSpinning=true;
  let info:EngineInfo;let fallbackReason:string|undefined;let deviceLost:string|undefined;
  type GpuDevice={lost:Promise<{reason:string;message:string}>;destroy:()=>void};
  let gpuDevice:GpuDevice|undefined;

  async function createSession(){
    return ort.InferenceSession.create(modelData,{
      executionProviders:provider==='webgpu'?['webgpu','wasm']:['wasm'],
      graphOptimizationLevel:'all',enableGraphCapture:false,
      extra:{session:{intra_op:{allow_spinning:allowSpinning?'1':'0'}}},
    });
  }
  async function fallback(error:unknown){
    if(provider!=='webgpu'||!allowFallback)throw error;
    fallbackReason=error instanceof Error?error.message:String(error);
    try{await session?.release();}catch{/* A lost GPU device may prevent release. */}
    provider='wasm';deviceLost=undefined;gpuDevice?.destroy();gpuDevice=undefined;session=await createSession();
    if(info){info={...info,provider:'WebAssembly CPU',fallbackReason};send({type:'backend',info});}
  }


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
    let outputs:Ort.InferenceSession.OnnxValueMapType|undefined;
    try{
      try{
        if(deviceLost)throw new Error(deviceLost);
        outputs=await session.run(feeds);
        validateAudio(outputs[session.outputNames[0]].data);
      }catch(error){
        if(provider!=='webgpu'||!allowFallback)throw error;
        if(outputs)for(const tensor of Object.values(outputs))tensor.dispose();outputs=undefined;
        await fallback(error);
        outputs=await session.run(feeds);validateAudio(outputs[session.outputNames[0]].data);
      }
      if(timings){timings.phonemizeMs+=prepared.phonemizeMs;timings.tensorMs+=prepared.tensorMs;timings.inferenceMs+=performance.now()-started;}
      return (outputs[session.outputNames[0]].data as Float32Array).slice();
    }finally{
      if(outputs)for(const tensor of Object.values(outputs))tensor.dispose();
      for(const tensor of Object.values(feeds))tensor.dispose();
    }
  }
  async function initialize(options:{threads?:number;allowSpinning?:boolean;allowFallback?:boolean;verbose?:boolean}):Promise<void>{
    allowFallback=options.allowFallback!==false;allowSpinning=options.allowSpinning!==false;
    if(options.verbose)ort.env.logLevel='verbose';
    const start=performance.now();let mp=0,vp=0;
    const progress=()=>send({type:'loading',progress:Math.round(mp*80+vp*8),message:'Downloading Nano model · about 60 MB on first visit'});
    send({type:'loading',progress:0,message:'Checking your browser’s model cache…'});
    const [model,archive]=await Promise.all([download('kitten_tts_nano_v0_8.onnx',56767095,p=>{mp=p;progress();}),download('voices.npz',3278902,p=>{vp=p;progress();}),phonemize('Ready.','en-us')]);
    send({type:'loading',progress:89,message:'Preparing eight voices…'});prepareInputs=createSpeechInputs(archive.data);
    modelData=model.data;
    const threads=selectWasmThreads({isolated:self.crossOriginIsolated,sharedMemory:typeof SharedArrayBuffer!=='undefined',hardwareConcurrency:navigator.hardwareConcurrency,requested:options.threads});
    ort.env.wasm.numThreads=threads;ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
    send({type:'loading',progress:92,message:'Starting the on-device speech engine…'});
    let gpu:EngineInfo['gpu'];
    try{
      if(provider==='webgpu'){
        type Adapter={info:{vendor:string;architecture:string;isFallbackAdapter:boolean};features:Set<string>;limits:{maxBufferSize:number;maxStorageBufferBindingSize:number};requestDevice:(options:object)=>Promise<GpuDevice>};
        const gpuApi=(navigator as Navigator&{gpu?:{requestAdapter:()=>Promise<Adapter|null>}}).gpu;
        const adapter=await gpuApi?.requestAdapter();
        if(!adapter)throw new Error('WebGPU is unavailable in this browser.');
        if(adapter.info.isFallbackAdapter)throw new Error('A hardware WebGPU adapter is unavailable.');
        ort.env.webgpu.adapter=adapter;
        gpu={vendor:adapter.info.vendor,architecture:adapter.info.architecture,isFallbackAdapter:adapter.info.isFallbackAdapter,features:[...adapter.features]};
        // Check device creation before entering ORT's native Asyncify initialization.
        // Let ORT own its actual device and choose the features/limits its kernels require.
        const probe=await adapter.requestDevice({});probe.destroy();
      }
      session=await createSession();
      if(provider==='webgpu'){
        gpuDevice=await ort.env.webgpu.device as GpuDevice;
        void gpuDevice.lost.then(loss=>{if(provider==='webgpu')deviceLost='WebGPU device lost: '+(loss.message||loss.reason);});
      }
    }catch(error){await fallback(error);}
    send({type:'loading',progress:97,message:'Getting your voice ready…'});
    await infer('Ready.','Jasper');
    info={model:MODEL,revision:REVISION,provider:provider==='webgpu'?'WebGPU + WebAssembly':'WebAssembly CPU',requestedProvider,threads:ort.env.wasm.numThreads,sampleRate:SR,loadMs:performance.now()-start,cached:model.cached&&archive.cached,warmed:true,isolated:self.crossOriginIsolated,gpu,fallbackReason};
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
      scope.postMessage({type:'complete',job:message.job,pcm:joined,timings,provider:info.provider},[joined.buffer]);
  }
  const jobs=new LatestJobQueue<GenerateRequest>(async(message,isCurrent)=>{
    if(!loading)throw new Error('The engine is not loaded.');
    await loading;
    if(isCurrent())await generate(message,isCurrent);
  },(error,message)=>send({type:'error',job:message.job,message:error instanceof Error?error.message:String(error)}));
  scope.onmessage=async(event)=>{
    try{
      if(event.data.type==='load'){loading??=initialize(event.data);await loading;}
      if(event.data.type==='generate')jobs.submit(event.data);
      if(event.data.type==='cancel')jobs.cancel(event.data.job);
    }catch(error){send({type:'error',message:error instanceof Error?error.message:String(error)});}
  };
}

function validateAudio(data:unknown):asserts data is Float32Array{
  if(!(data instanceof Float32Array)||!data.length)throw new Error('The speech engine returned empty audio.');
  let peak=0;
  for(const sample of data){if(!Number.isFinite(sample))throw new Error('The speech engine returned invalid audio.');peak=Math.max(peak,Math.abs(sample));}
  if(peak<0.001)throw new Error('The speech engine returned silent audio.');
}

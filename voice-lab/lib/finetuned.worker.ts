import * as ort from 'onnxruntime-web/webgpu';
import {loadKuralOnnx} from './kural-onnx.mjs';
import {FINETUNED_VOICES,finetunedBundleUrl} from './finetuned-source.mjs';
import {LatestJobQueue} from './latest-job';
import {selectWasmThreads} from './runtime';
import type {GenerateRequest,WorkerReply} from './types';

/** A fine-tuned Kural Qwen voice: /engine/finetuned.worker.js?voice=madhan|kavi.
 * The ONNX bundle streams from the pinned Hugging Face revision and is kept in Cache Storage. */
const scope=self as unknown as {postMessage(data:WorkerReply,transfer?:Transferable[]):void;onmessage:((event:MessageEvent)=>void)|null};
const key=new URL(self.location.href).searchParams.get('voice');
const voice=key==='madhan'||key==='kavi'?FINETUNED_VOICES[key]:undefined;
const sampleRate=24000,framesPerSecond=12.5,chunkFrames=12;
// The int4 talker often misses its end token and keeps producing near-silence, so a take also
// ends on the first quiet chunk after speech or at a budget for slow (90 wpm) speech.
const speechRms=.02,quietRms=.01;
type Engine=Awaited<ReturnType<typeof loadKuralOnnx>>;
let ready:Promise<Engine>|undefined;

const rms=(pcm:Float32Array)=>Math.sqrt(pcm.reduce((sum,value)=>sum+value*value,0)/Math.max(1,pcm.length));
const frameBudget=(text:string)=>Math.min(512,Math.ceil(text.trim().split(/\s+/).length*framesPerSecond*60/90)+25);

async function initialize(){
  if(!voice)throw new Error('Unknown fine-tuned voice.');
  const start=performance.now();
  const message=`Downloading ${voice.label} · about ${(voice.bytes/1e9).toFixed(1)} GB on first visit`;
  scope.postMessage({type:'loading',progress:1,message});
  // The WebGPU typings are not installed; only the adapter check is needed here.
  const gpu=(navigator as Navigator&{gpu?:{requestAdapter():Promise<{info?:{isFallbackAdapter?:boolean}}|null>}}).gpu;
  const adapter=await gpu?.requestAdapter().catch(()=>null);
  const provider=adapter&&!adapter.info?.isFallbackAdapter?'webgpu':'wasm';
  const threads=selectWasmThreads({isolated:self.crossOriginIsolated,sharedMemory:typeof SharedArrayBuffer!=='undefined',hardwareConcurrency:navigator.hardwareConcurrency,requested:4});
  ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  let cache:Cache|undefined,received=0,reported=0,cachedAll=true;
  try{cache=await caches.open('kural-finetuned-'+voice.revision);}catch{/* Storage may be disabled. */}
  const progress=(bytes:number)=>{
    received+=bytes;
    const percent=Math.max(1,Math.min(97,Math.floor(97*received/voice.bytes)));
    if(percent!==reported){reported=percent;scope.postMessage({type:'loading',progress:percent,message});}
  };
  // Files are immutable at a pinned revision, so a cached copy never needs revalidation.
  async function fetchBytes(url:string):Promise<ArrayBuffer>{
    const hit=await cache?.match(url).catch(()=>undefined);
    if(hit){const data=await hit.arrayBuffer();progress(data.byteLength);return data;}
    cachedAll=false;
    const response=await fetch(url);
    if(!response.ok||!response.body)throw new Error(`${voice!.label}’s model files could not download (${response.status}).`);
    // The cache copy streams from a tee, and the download fills one buffer, so the 0.9 GB vocoder is held once.
    const stored=cache?.put(url,response.clone()).catch(()=>{/* Quota errors do not stop synthesis. */});
    const reader=response.body.getReader();
    let data=new Uint8Array(Number(response.headers.get('content-length'))||0),size=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(size+value.length>data.length){const grown=new Uint8Array(Math.max(2*data.length,size+value.length));grown.set(data.subarray(0,size));data=grown;}
      data.set(value,size);size+=value.length;progress(value.length);
    }
    await stored;
    return size===data.length?data.buffer:data.slice(0,size).buffer;
  }
  const engine=await loadKuralOnnx(finetunedBundleUrl(voice),{provider,threads,fetchBytes});
  scope.postMessage({type:'ready',info:{
    model:`${voice.label} · fine-tuned Qwen3-TTS 0.6B (ONNX int4)`,revision:voice.revision,
    provider:provider==='webgpu'?'WebGPU':'WebAssembly CPU',threads,sampleRate,loadMs:performance.now()-start,
    cached:cachedAll,warmed:false,streaming:true,naturalPaceOnly:true,isolated:self.crossOriginIsolated,
  }});
  return engine;
}

const jobs=new LatestJobQueue<GenerateRequest>(async(request,isCurrent)=>{
  if(!ready)throw new Error(`${voice?.label??'The fine-tuned voice'} is not loaded.`);
  const engine=await ready;
  if(!isCurrent())return;
  const controller=new AbortController(),chunks:Float32Array[]=[];
  let spoken=false,quiet=false;
  try{
    await engine.generate(request.text,{signal:controller.signal,maxFrames:frameBudget(request.text),chunkFrames,onChunk(pcm:Float32Array){
      if(!isCurrent()){controller.abort();return;}
      const level=rms(pcm);
      if(spoken&&level<quietRms){quiet=true;controller.abort();return;}
      spoken||=level>=speechRms;
      const chunk=pcm.slice();chunks.push(pcm);
      scope.postMessage({type:'chunk',job:request.job,chunk,index:chunks.length-1,count:0},[chunk.buffer]);
    }});
  }catch(error){
    if(!controller.signal.aborted)throw error;
    if(!quiet)return;
  }
  if(!isCurrent())return;
  if(!spoken)throw new Error(`${voice!.label} did not produce speech. Please retry.`);
  const pcm=new Float32Array(chunks.reduce((length,chunk)=>length+chunk.length,0));
  let offset=0;
  for(const chunk of chunks){pcm.set(chunk,offset);offset+=chunk.length;}
  scope.postMessage({type:'complete',job:request.job,pcm},[pcm.buffer]);
},(error,request)=>scope.postMessage({type:'error',job:request.job,message:error instanceof Error?error.message:'Browser speech failed.'}));

scope.onmessage=({data})=>{
  if(data.type==='load'){
    ready??=initialize();
    ready.catch(error=>{ready=undefined;scope.postMessage({type:'error',message:error instanceof Error?error.message:'The fine-tuned voice could not load.'});});
  }else if(data.type==='generate')jobs.submit(data);
  else if(data.type==='cancel')jobs.cancel(data.job);
};

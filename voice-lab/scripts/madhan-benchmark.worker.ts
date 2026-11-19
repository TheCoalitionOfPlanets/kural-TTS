import * as ort from 'onnxruntime-web/webgpu';
import {istft,madhanDimensionOverrides,madhanModelFiles,prepareMadhanGpu,prepareMadhanInput,splitMadhanText,swaySchedule,type MadhanConditioning,type MadhanManifest} from '../lib/madhan';
import {selectWasmThreads} from '../lib/runtime';
import {planText} from '../lib/text';
import {createMadhanGpuState} from './madhan-gpu.mjs';

const scope=self as unknown as {postMessage:(message:unknown,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};
type Manifest=MadhanManifest&{precision:string};
let step:ort.InferenceSession,encoder:ort.InferenceSession|undefined,decoder:ort.InferenceSession,conditioning:MadhanConditioning,manifest:Manifest;
let specialize=false,residentMode=false,stepBytes:ArrayBuffer|undefined,stepOptions:ort.InferenceSession.SessionOptions,stepInputs:readonly ort.InferenceSession.ValueMetadata[]=[],stepFrames=-1;

function seededUniform(seed:number){
  let state=seed>>>0;
  return ()=>{state=(state+0x6d2b79f5)>>>0;let n=state;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return ((n^(n>>>14))>>>0)/4294967296;};
}

function noise(length:number,uniform:()=>number){
  const values=new Float32Array(length);
  for(let i=0;i<length;i+=2){const radius=Math.sqrt(-2*Math.log(Math.max(Number.MIN_VALUE,uniform()))),angle=2*Math.PI*uniform();values[i]=radius*Math.cos(angle);if(i+1<length)values[i+1]=radius*Math.sin(angle);}
  return values;
}

async function initialize(provider:'wasm'|'webgpu',requested:number,specializeShapes=false,gpuResident=false){
  const started=performance.now();
  specialize=specializeShapes;
  residentMode=gpuResident;
  if(residentMode&&provider!=='webgpu')throw new Error('GPU-resident diffusion requires WebGPU.');
  const threads=selectWasmThreads({isolated:self.crossOriginIsolated,sharedMemory:typeof SharedArrayBuffer!=='undefined',hardwareConcurrency:navigator.hardwareConcurrency,requested});
  ort.env.wasm.numThreads=threads;ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  let gpu;
  if(provider==='webgpu'){
    const adapter=await prepareMadhanGpu((navigator as Navigator&{gpu?:Parameters<typeof prepareMadhanGpu>[0]}).gpu);
    ort.env.webgpu.adapter=adapter;gpu={vendor:adapter.info.vendor,architecture:adapter.info.architecture,isFallbackAdapter:adapter.info.isFallbackAdapter,features:[...adapter.features]};
  }
  manifest=await (await fetch('/model/manifest.json')).json() as Manifest;
  madhanModelFiles(manifest);
  conditioning=await (await fetch('/model/conditioning.json')).json() as MadhanConditioning;
  const options:ort.InferenceSession.SessionOptions={executionProviders:[provider],graphOptimizationLevel:'all'};
  stepOptions=options;
  const load=async(name:string,settings=options)=>{
    const response=await fetch('/model/'+name);if(!response.ok)throw new Error('Missing model asset: '+name);
    const bytes=await response.arrayBuffer();if(specialize&&name==='diffusion.onnx')stepBytes=bytes;
    return ort.InferenceSession.create(bytes,settings);
  };
  if(manifest.encoder)encoder=await load(manifest.encoder,residentMode?{...options,preferredOutputLocation:'gpu-buffer'}:options);
  step=await load('diffusion.onnx');decoder=await load('vocoder.onnx');
  stepInputs=step.inputMetadata;
  return {provider,threads,gpu,precision:manifest.precision,cachedGraph:!!encoder,specializeShapes:specialize,gpuResident:residentMode,loadMs:performance.now()-started,isolated:self.crossOriginIsolated,hardwareConcurrency:navigator.hardwareConcurrency};
}

async function infer(text:string,uniform:()=>number){
  const started=performance.now(),{frames,tokens}=prepareMadhanInput(text,1,conditioning,manifest.maxFrames);
  const reference=Float32Array.from(conditioning.mel.flat()),cond=new Float32Array(frames*100);cond.set(reference);
  const feeds:Record<string,ort.Tensor>={cond:new ort.Tensor('float32',cond,[1,frames,100]),text:new ort.Tensor('int64',tokens,[1,frames]),time:new ort.Tensor('float32',new Float32Array(1),[1]),step_index:new ort.Tensor('int64',new BigInt64Array(1),[])};
  let cached:ort.InferenceSession.ReturnType|undefined;
  let resident:Awaited<ReturnType<typeof createMadhanGpuState>>|undefined;
  const times=swaySchedule(),steps:number[]=[];let x=noise(frames*100,uniform);
  const noiseHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',x.buffer)),b=>b.toString(16).padStart(2,'0')).join('');
  const select=(session:ort.InferenceSession,values:Record<string,ort.Tensor>)=>Object.fromEntries(session.inputNames.map(name=>[name,values[name]]));
  try{
    const encodingStarted=performance.now();
    if(encoder)cached=await encoder.run(select(encoder,feeds));
    const encoderMs=performance.now()-encodingStarted;
    const compileStarted=performance.now();
    if(specialize&&stepFrames!==frames){
      const shapes=Object.fromEntries(Object.entries({...feeds,...cached}).map(([name,value])=>[name,value.dims]));shapes.x=[1,frames,100];
      const overrides=madhanDimensionOverrides(stepInputs,shapes);
      const next=await ort.InferenceSession.create(stepBytes!,{...stepOptions,freeDimensionOverrides:overrides}),previous=step;
      step=next;stepFrames=frames;await previous.release();
    }
    if(residentMode)resident=await createMadhanGpuState(ort.env.webgpu.device,x);
    const output=resident?ort.Tensor.fromGpuBuffer(resident.velocity,{dataType:'float32',dims:[1,frames,100]}):undefined;
    const compileMs=performance.now()-compileStarted;
    for(let i=0;i<32;i++){
      (feeds.time.data as Float32Array)[0]=times[i];
      (feeds.step_index.data as BigInt64Array)[0]=BigInt(i);
      const input=resident?ort.Tensor.fromGpuBuffer(resident.input,{dataType:'float32',dims:[1,frames,100]}):new ort.Tensor('float32',x,[1,frames,100]),tick=performance.now();let result:ort.InferenceSession.ReturnType|undefined;
      try{
        const inputs=select(step,{...feeds,...cached,x:input});
        result=output?await step.run(inputs,{velocity:output}):await step.run(inputs);
        const dt=times[i+1]-times[i];
        if(resident)resident.integrate(dt);
        else{const velocity=result.velocity.data as Float32Array;for(let j=0;j<x.length;j++)x[j]+=velocity[j]*dt;}
      }finally{if(!resident)input.dispose();if(result)for(const value of Object.values(result))if(value!==output)value.dispose();}
      steps.push(performance.now()-tick);scope.postMessage({type:'progress',step:i+1,elapsedMs:performance.now()-started,frames});
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    if(resident)x=(await resident.read())!;
    x.set(reference);
    const generated=frames-conditioning.audioFrames,mel=new Float32Array(100*generated),decodeStarted=performance.now();
    for(let frame=0;frame<generated;frame++)for(let band=0;band<100;band++)mel[band*generated+frame]=x[(frame+conditioning.audioFrames)*100+band];
    const input=new ort.Tensor('float32',mel,[1,100,generated]);let result:ort.InferenceSession.ReturnType|undefined;
    try{
      result=await decoder.run({mel:input});const pcm=istft(result.spectrum.data as Float32Array,generated);
      for(let i=0;i<pcm.length;i++)pcm[i]*=conditioning.rmsScale;
      return {pcm,frames,noiseHash,encoderMs,compileMs,steps,decodeMs:performance.now()-decodeStarted,totalMs:performance.now()-started};
    }finally{input.dispose();if(result)for(const value of Object.values(result))value.dispose();}
  }finally{
    try{await resident?.dispose();}finally{
    for(const value of Object.values(feeds))value.dispose();
    if(cached)for(const value of Object.values(cached))value.dispose();
    }
  }
}

async function generate(text:string,seed:number){
  const started=performance.now(),phrases=planText(text,'enhanced').phrases.flatMap(phrase=>splitMadhanText(phrase.text,1,conditioning,manifest.maxFrames));
  const parts:Awaited<ReturnType<typeof infer>>[]=[],uniform=seededUniform(seed);let firstChunkMs:number|undefined;
  for(let i=0;i<phrases.length;i++){
    parts.push(await infer(phrases[i],uniform));firstChunkMs??=performance.now()-started;
  }
  const pcm=new Float32Array(parts.reduce((sum,part)=>sum+part.pcm.length,0));let offset=0;
  for(const part of parts){pcm.set(part.pcm,offset);offset+=part.pcm.length;}
  scope.postMessage({type:'complete',pcm,firstChunkMs,frames:parts.map(part=>part.frames),noiseHash:parts.map(part=>part.noiseHash),encoderMs:parts.reduce((sum,part)=>sum+part.encoderMs,0),compileMs:parts.reduce((sum,part)=>sum+part.compileMs,0),steps:parts.flatMap(part=>part.steps),decodeMs:parts.reduce((sum,part)=>sum+part.decodeMs,0),phraseCount:phrases.length,totalMs:performance.now()-started},[pcm.buffer]);
}

scope.onmessage=async({data})=>{
  try{
    if(data.type==='load')scope.postMessage({type:'ready',info:await initialize(data.provider,data.threads,data.specializeShapes,data.gpuResident)});
    if(data.type==='generate')await generate(data.text,data.seed);
  }catch(error){scope.postMessage({type:'error',message:error instanceof Error?error.message:String(error)});}
};

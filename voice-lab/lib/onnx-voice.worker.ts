import * as ort from 'onnxruntime-web/wasm';
import {phonemize} from 'phonemizer';
import {KittenG2P,type KittenLexiconData} from './kitten-g2p';
import {parseVoiceMeta,safeFolder} from './voice-package.mjs';
import {planText} from './text';
import {shapePhrase} from './prosody';
import {LatestJobQueue} from './latest-job';
import {selectWasmThreads} from './runtime';
import type {EngineInfo,GenerateRequest,GenerationTimings,WorkerReply} from './types';

/** Shared inference for discovered KittenTTS 2 packages; no voice-specific paths or defaults.
 * The catalog supplies the folder and content revision. Synthesis follows KittenTTS2Tiny:
 * tokens [0] + phonemes + [10] + [0], the style row of the token count, end-token frames cut, 5 ms fades. */
const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};
const send=(data:WorkerReply)=>scope.postMessage(data);
const SR=24000,END_TOKEN=10,MAX_PHON=350,GAP=Math.round(.15*SR);
/** phonemize_v1.FOLD: espeak marks the vocabulary has no row for. */
const FOLD:[RegExp,string][]=[[/[̪̩̯̍\u0005-\u0008{}[\]¿¡]/g,''],[/[ɭɫ]/g,'l'],[/ɵ/g,'ø'],[/ε/g,'ɛ'],[/ /g,' ']];
type Meta=ReturnType<typeof parseVoiceMeta>;
const params=new URL(self.location.href).searchParams;
const DIR=params.get('folder')??'';
const LABEL=params.get('name')||DIR;
const REVISION=params.get('revision')??'';
const BASE='/'+encodeURIComponent(DIR)+'/';

let session:ort.InferenceSession;let g2p:KittenG2P;let styles:Float32Array;let meta:Meta;let vocab:Map<string,number>;
let loading:Promise<void>|undefined;let info:EngineInfo;

async function fetchFile(name:string,onProgress:(fraction:number)=>void):Promise<{data:ArrayBuffer;cached:boolean}>{
  const url=new URL(BASE+name,self.location.origin).href+'?v='+encodeURIComponent(REVISION);
  let cache:Cache|undefined;
  try{cache=await caches.open('kural-'+DIR);const hit=await cache.match(url);if(hit){onProgress(1);return {data:await hit.arrayBuffer(),cached:true};}}catch{/* Storage may be disabled. */}
  const response=await fetch(url);
  if(!response.ok)throw new Error(`${LABEL}’s voice files are missing (${name}, ${response.status}). Check the voice package.`);
  const total=Number(response.headers.get('content-length'))||0;
  const reader=total>0?response.body?.getReader():undefined;let data:ArrayBuffer;
  if(!reader){data=await response.arrayBuffer();onProgress(1);}
  else{const parts:Uint8Array[]=[];let received=0;for(;;){const {done,value}=await reader.read();if(done)break;parts.push(value);received+=value.length;onProgress(Math.min(received/total,1));}const all=new Uint8Array(received);let o=0;for(const p of parts){all.set(p,o);o+=p.length;}data=all.buffer;}
  if(cache)try{await cache.put(url,new Response(data.slice(0)));}catch{/* Quota errors do not stop synthesis. */}
  return {data,cached:false};
}

async function initialize(options:{threads?:number}){
  if(!safeFolder(DIR)||!REVISION)throw new Error('Choose a valid voice package from the catalog.');
  const start=performance.now();
  send({type:'loading',progress:2,message:`Loading ${LABEL}’s voice…`});
  const response=await fetch(BASE+'meta.json',{cache:'no-store'});
  if(!response.ok)throw new Error(`${LABEL}’s voice metadata is missing.`);
  meta=parseVoiceMeta(await response.json());
  // KittenTTS 2 English uses the v1 symbol set (vocab minus U+0289).
  vocab=new Map(Object.entries(meta.vocab).filter(([symbol])=>symbol!=='ʉ'));
  let mp=0,lp=0;const progress=()=>send({type:'loading',progress:Math.round(5+mp*70+lp*15),message:`Downloading ${LABEL}${Number(params.get('downloadMB'))?` · about ${params.get('downloadMB')} MB on first visit`:''}`});
  const modelFile=meta.model;
  const [model,lexicon,style]=await Promise.all([
    fetchFile(modelFile,p=>{mp=p;progress();}),fetchFile('lexicon.json',p=>{lp=p;progress();}),fetchFile('style.bin',()=>{}),phonemize('Ready.','en-us'),
  ]);
  send({type:'loading',progress:91,message:`Preparing ${LABEL}’s pronunciation dictionary…`});
  g2p=new KittenG2P(JSON.parse(new TextDecoder().decode(lexicon.data)) as KittenLexiconData);
  styles=new Float32Array(style.data);
  if(styles.length!==meta.styleRows*256||styles.some(value=>!Number.isFinite(value)))throw new Error(`${LABEL}’s voice style file is damaged.`);
  ort.env.wasm.numThreads=selectWasmThreads({isolated:self.crossOriginIsolated,sharedMemory:typeof SharedArrayBuffer!=='undefined',hardwareConcurrency:navigator.hardwareConcurrency,requested:options.threads});
  ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  send({type:'loading',progress:94,message:`Starting ${LABEL} on your device…`});
  session=await ort.InferenceSession.create(model.data,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  if(!['input_ids','style','speed'].every(name=>session.inputNames.includes(name))||!['waveform','durations'].every(name=>session.outputNames.includes(name)))throw new Error(`${LABEL} is not a compatible KittenTTS 2 ONNX model.`);
  send({type:'loading',progress:97,message:`Getting ${LABEL} ready…`});
  await speakPhrase('Ready.',1);
  info={model:LABEL,revision:REVISION,provider:'WebAssembly CPU',threads:ort.env.wasm.numThreads,sampleRate:SR,loadMs:performance.now()-start,cached:model.cached&&lexicon.cached&&style.cached,warmed:true,isolated:self.crossOriginIsolated};
  send({type:'ready',info});
}

/** front_end(): one phoneme string, cut at spaces into chunks of at most MAX_PHON symbols. */
function phonemeChunks(phonemes:string):string[]{
  let ps=phonemes.trim();for(const [from,to] of FOLD)ps=ps.replace(from,to);
  ps=[...ps].filter(c=>vocab.has(c)).join('');
  const chunks:string[]=[];
  while(ps.length>MAX_PHON){const cut=ps.lastIndexOf(' ',MAX_PHON);const at=cut>0?cut:MAX_PHON;chunks.push(ps.slice(0,at));ps=ps.slice(at).trim();}
  if(ps)chunks.push(ps);
  return chunks;
}
async function runChunk(phonemes:string,speed:number,keepStart:boolean):Promise<Float32Array>{
  const tokens=[0,...[...phonemes].map(c=>vocab.get(c)!),END_TOKEN,0];
  const row=Math.min(tokens.length-1,meta.styleRows-1);
  const feeds={input_ids:new ort.Tensor('int64',BigInt64Array.from(tokens.map(BigInt)),[1,tokens.length]),style:new ort.Tensor('float32',styles.slice(row*256,(row+1)*256),[1,256]),speed:new ort.Tensor('float32',Float32Array.of(speed),[1])};
  const outputs=await session.run(feeds);
  try{
    const wav=outputs.waveform.data as Float32Array,dur=Array.from(outputs.durations.data as BigInt64Array,Number);
    const total=dur.reduce((a,b)=>a+b,0),spf=Math.max(1,Math.round(wav.length/Math.max(total,1)));
    const lead=keepStart?0:Math.max(0,dur[0]-1)*spf,trail=Math.max(0,dur.at(-1)!-1)*spf;
    let w=Float32Array.from(wav,v=>Math.max(-1,Math.min(1,Number.isFinite(v)?v:0)));
    if(lead+trail+spf<w.length)w=w.slice(lead,w.length-trail);
    const fade=Math.min(120,Math.floor(w.length/8));
    for(let i=0;i<fade;i++){const g=fade>1?i/(fade-1):1;w[i]*=g;w[w.length-1-i]*=g;}
    return w;
  }finally{for(const t of Object.values(outputs))t.dispose();for(const t of Object.values(feeds))t.dispose();}
}
async function speakPhrase(text:string,speed:number):Promise<Float32Array>{
  const chunks=phonemeChunks(await g2p.phonemize(text));
  if(!chunks.length)throw new Error(`${LABEL} could not pronounce this text.`);
  const pieces:Float32Array[]=[];
  for(let i=0;i<chunks.length;i++){if(i)pieces.push(new Float32Array(GAP));pieces.push(await runChunk(chunks[i],speed,i===0));}
  const out=new Float32Array(pieces.reduce((n,p)=>n+p.length,0));let o=0;for(const p of pieces){out.set(p,o);o+=p.length;}
  let peak=0;for(const v of out)peak=Math.max(peak,Math.abs(v));
  if(peak<.001)throw new Error(`${LABEL} returned silent audio.`);
  return out;
}

const delay=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
const jobs=new LatestJobQueue<GenerateRequest>(async(message,isCurrent)=>{
  if(!loading)throw new Error('The engine is not loaded.');await loading;if(!isCurrent())return;
  if(!Number.isFinite(message.speed)||message.speed<.5||message.speed>2)throw new Error('Choose a speed between 0.5x and 2x.');
  const timings:GenerationTimings|undefined=message.measure?{planMs:0,phonemizeMs:0,tensorMs:0,inferenceMs:0,shapeMs:0,assemblyMs:0}:undefined;
  const plan=planText(message.text,'enhanced',message.continuation);const pieces:Float32Array[]=[];
  for(let i=0;i<plan.phrases.length;i++){
    if(!isCurrent())return;
    const phrase=plan.phrases[i],started=performance.now();
    const raw=await speakPhrase(phrase.text,message.speed);
    if(timings)timings.inferenceMs+=performance.now()-started;
    await delay();if(!isCurrent())return;
    const pcm=shapePhrase(raw,phrase.boundary,message.speed,!message.continuation&&i===plan.phrases.length-1);pieces.push(pcm);
    const chunk=pcm.slice();scope.postMessage({type:'chunk',job:message.job,chunk,index:i,count:plan.phrases.length},[chunk.buffer]);
  }
  if(!isCurrent())return;
  const joined=new Float32Array(pieces.reduce((n,a)=>n+a.length,0));let offset=0;
  for(const piece of pieces){joined.set(piece,offset);offset+=piece.length;}
  scope.postMessage({type:'complete',job:message.job,pcm:joined,timings,provider:info.provider},[joined.buffer]);
},(error,message)=>send({type:'error',job:message.job,message:error instanceof Error?error.message:`${LABEL} could not speak.`}));

scope.onmessage=async({data})=>{
  try{
    if(data.type==='load'){loading??=initialize(data);await loading;}
    if(data.type==='generate')jobs.submit(data);
    if(data.type==='cancel')jobs.cancel(data.job);
  }catch(error){loading=undefined;send({type:'error',message:error instanceof Error?error.message:`${LABEL}’s voice could not load.`});}
};

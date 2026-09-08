import * as ort from 'onnxruntime-web/wasm';
import { phonemize } from 'phonemizer';
import { unzipSync } from 'fflate';
import { planText } from './text';
import type { EngineInfo, Mode, WorkerReply } from './types';

const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};
const REVISION='7a1db645b1f3ab9420761d87428e042b9cec3f26';
const MODEL='KittenML/kitten-tts-nano-0.8';
const BASE=`https://huggingface.co/${MODEL}/resolve/${REVISION}/`;
const SR=24000;
const aliases:Record<string,string>={Bella:'expr-voice-2-f',Jasper:'expr-voice-2-m',Luna:'expr-voice-3-f',Bruno:'expr-voice-3-m',Rosie:'expr-voice-4-f',Hugo:'expr-voice-4-m',Kiki:'expr-voice-5-f',Leo:'expr-voice-5-m'};
let session:ort.InferenceSession; let voices:Record<string,Float32Array>={}; let loading:Promise<void>|undefined;let running=false;
const symbols='$'+';:,.!?¡¿—…"«»"" '+'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'+"ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";
const vocab=new Map(Array.from(symbols).map((s,i)=>[s,i]));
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
function readVoices(buffer:ArrayBuffer):Record<string,Float32Array> {
  const files=unzipSync(new Uint8Array(buffer));const result:Record<string,Float32Array>={};
  for(const [name,bytes] of Object.entries(files)){
    if(!name.endsWith('.npy'))continue;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes[0]!==147||new TextDecoder().decode(bytes.slice(1,6))!=='NUMPY')throw new Error('Invalid voice archive.');
    const major=bytes[6]; const headerSize=major===1?view.getUint16(8,true):view.getUint32(8,true);const offset=(major===1?10:12)+headerSize;
    const header=new TextDecoder().decode(bytes.slice(major===1?10:12,offset));
    if(!/['"]descr['"]:\s*['"]<f4['"]/.test(header)||!/\(400,\s*256\)/.test(header))throw new Error('Unsupported voice embedding format.');
    result[name.replace(/\.npy$/,'')]=new Float32Array(bytes.slice(offset).buffer);
  }
  for(const name of Object.values(aliases))if(!result[name])throw new Error('Voice missing from the model archive.');
  return result;
}
async function infer(text:string,voice:string,mode:Mode,speed=1):Promise<Float32Array> {
  const id=aliases[voice];if(!id)throw new Error('Choose one of the eight available voices.');
  const phones=(await phonemize(text,'en-us')).join(' ');
  const spaced=(phones.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu)||[]).join(' ');
  const tokens=[0,...Array.from(spaced).filter(c=>vocab.has(c)).map(c=>vocab.get(c)!),10,0];
  if(tokens.length>510)throw new Error('This phrase has too many phonemes. Add punctuation or shorten the text.');
  const row=Math.min(text.length,399);const embedding=voices[id].slice(row*256,(row+1)*256);
  const feeds={input_ids:new ort.Tensor('int64',BigInt64Array.from(tokens.map(BigInt)),[1,tokens.length]),style:new ort.Tensor('float32',embedding,[1,256]),speed:new ort.Tensor('float32',Float32Array.of((id==='expr-voice-4-m'?.9:.8)*speed),[1])};
  const outputs=await session.run(feeds);const raw=outputs[session.outputNames[0]].data as Float32Array;
  let end=raw.length;
  if(mode==='original')end=Math.max(0,raw.length-5000);
  else {
    // Remove only trailing low-energy windows, preserving 60 ms for the final phoneme.
    let cursor=raw.length;
    while(cursor>Math.max(0,raw.length-5000)+240){let energy=0;for(let i=cursor-240;i<cursor;i++)energy+=raw[i]*raw[i];if(Math.sqrt(energy/240)>.0008)break;cursor-=240;}
    end=Math.min(raw.length,cursor+1440);
  }
  const pcm=raw.slice(0,end);
  for(const tensor of Object.values(outputs))tensor.dispose();for(const tensor of Object.values(feeds))tensor.dispose();
  if(pcm.length===0||pcm.some(x=>!Number.isFinite(x)))throw new Error('The model returned empty or invalid audio. Try a complete spoken sentence.');
  return pcm;
}
async function initialize():Promise<void>{
  const start=performance.now();let mp=0,vp=0;
  const progress=()=>send({type:'loading',progress:Math.round(mp*80+vp*8),message:'Downloading Nano model · about 60 MB on first visit'});
  send({type:'loading',progress:0,message:'Checking your browser’s model cache…'});
  const [model,archive]=await Promise.all([download('kitten_tts_nano_v0_8.onnx',56767095,p=>{mp=p;progress();}),download('voices.npz',3278902,p=>{vp=p;progress();})]);
  send({type:'loading',progress:89,message:'Preparing eight voices…'});voices=readVoices(archive.data);
  ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths=new URL('/ort/',self.location.origin).href;
  send({type:'loading',progress:92,message:'Starting the on-device speech engine…'});
  session=await ort.InferenceSession.create(model.data,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  send({type:'loading',progress:97,message:'Getting your voice ready…'});
  await infer('Ready.','Jasper','original');
  const info:EngineInfo={model:MODEL,revision:REVISION,provider:'WebAssembly CPU',threads:1,sampleRate:SR,loadMs:performance.now()-start,cached:model.cached&&archive.cached,warmed:true};
  send({type:'ready',info});
}
async function generate(message:{job:string;text:string;voice:string;speed:number}){
  if(running)throw new Error('Speech is already being generated.');running=true;
  try{
    if(!Number.isFinite(message.speed)||message.speed<.5||message.speed>2)throw new Error('Choose a speed between 0.5x and 2x.');
    const plan=planText(message.text,'enhanced');const pieces:Float32Array[]=[];
    for(let i=0;i<plan.chunks.length;i++){
      const pcm=await infer(plan.chunks[i],message.voice,'enhanced',message.speed);pieces.push(pcm);
      const chunk=pcm.slice();scope.postMessage({type:'chunk',job:message.job,chunk,index:i,count:plan.chunks.length},[chunk.buffer]);
      await delay();
    }
    const length=pieces.reduce((n,a)=>n+a.length,0);const joined=new Float32Array(length);let offset=0;
    for(const piece of pieces){joined.set(piece,offset);offset+=piece.length;}
    scope.postMessage({type:'complete',job:message.job,pcm:joined},[joined.buffer]);
  }finally{running=false;}
}
scope.onmessage=async(event)=>{
  try{
    if(event.data.type==='load'){loading=initialize();await loading;}
    if(event.data.type==='generate'){if(!loading)throw new Error('The engine is not loaded.');await loading;await generate(event.data);}
  }catch(error){send({type:'error',message:error instanceof Error?error.message:String(error)});}
};

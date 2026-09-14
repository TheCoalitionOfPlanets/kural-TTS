// Native CPU feasibility measurement with the browser application's exact input/audio code.
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { buildNativePipeline } from './native-pipeline.mjs';
import { median } from './statistics.mjs';

const snapshot='../.cache/repo-review/models/models--KittenML--kitten-tts-nano-0.8/snapshots/7a1db645b1f3ab9420761d87428e042b9cec3f26';
const {values}=parseArgs({options:{
  python:{type:'string',default:'../.cache/python312/python.exe'},model:{type:'string',default:snapshot+'/kitten_tts_nano_v0_8.onnx'},
  archive:{type:'string',default:snapshot+'/voices.npz'},output:{type:'string',default:'outputs/benchmarks/native'},
  threads:{type:'string',default:'1,2,4'},voices:{type:'string',default:'Bella,Jasper'},repeats:{type:'string',default:'3'},
  sentence:{type:'string',default:'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.'},
  seed:{type:'string',default:'20260909'},'no-spinning':{type:'boolean',default:false},
}});
const counts=values.threads.split(',').map(Number),repeats=Number(values.repeats),voices=values.voices.split(',');
if(counts.some(n=>!Number.isInteger(n)||n<1||n>12)||new Set(counts).size!==counts.length)throw new Error('Invalid thread counts');
if(!Number.isInteger(repeats)||repeats<3||repeats>100)throw new Error('Use 3 to 100 repetitions');
if(!Number.isInteger(Number(values.seed))||Number(values.seed)<0||Number(values.seed)>0xffffffff)throw new Error('Seed must be an unsigned 32-bit integer');
let state=Number(values.seed)>>>0;
function shuffle(items){const a=[...items];for(let i=a.length-1;i>0;i--){state=(Math.imul(1664525,state)+1013904223)>>>0;const j=Math.floor(state/2**32*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
const directory=resolve(values.output);await mkdir(directory,{recursive:true});
const pipeline=await buildNativePipeline(directory);
const {initializeVoices,prepareInputs,planText,shapePhrase,voiceNames}=await import(pathToFileURL(pipeline.nodeFile));
if(voices.some(v=>!voiceNames.includes(v))||new Set(voices).size!==voices.length)throw new Error('Invalid voices');
const archive=await readFile(resolve(values.archive));initializeVoices(archive.buffer.slice(archive.byteOffset,archive.byteOffset+archive.byteLength));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const result={schemaVersion:1,startedAt:new Date().toISOString(),sentence:values.sentence,voices,repeats,seed:Number(values.seed),threadCounts:counts,spinning:!values['no-spinning'],publicSpeed:1,
  modelSha256:hash(await readFile(resolve(values.model))),voicesSha256:hash(archive),pipeline,
  environment:{cpu:os.cpus()[0]?.model,logicalProcessors:os.cpus().length,platform:os.platform(),release:os.release(),node:process.version,totalMemoryBytes:os.totalmem(),freeMemoryStart:os.freemem()},
  methodology:{pipeline:'Original JS text/phoneme inputs and audio shaping with native Python ONNX Runtime CPU; local stdio RPC included.',
    order:counts.length>1?'Shuffle configurations each round; recreate and warm session for every configuration block.':'One resident session; excluded warmup per voice then shuffled measured rounds.',
    excluded:['Model/session loading','Warmups','HTTP/network transfer','Speaker playback','WAV encoding','Post-timing audio validation'],
    inferenceMs:'Sum of native session.run wall times.',localPipelineMs:'Request start through complete shaped PCM assembly, including text preparation, serialization, local RPC, output conversion and two phrase yields.',
    inputParity:'SHA256 for every tensor is computed in Node and independently checked in Python on every inference.'},sessions:[],warmups:[],trials:[]};
const checkpoint=()=>writeFile(resolve(directory,'benchmark.json'),JSON.stringify(result,null,2)+'\n');
const child=spawn(resolve(values.python),['-u',resolve('scripts/native-inference-host.py'),resolve(values.model)],{stdio:['pipe','pipe','pipe'],windowsHide:true});
let sequence=0;const pending=new Map();let hostError='';
child.stderr.on('data',data=>{hostError=(hostError+data).slice(-6000);});
child.on('error',error=>{for(const request of pending.values())request.reject(error);});
child.on('exit',(code)=>{for(const request of pending.values())request.reject(new Error(`Native host exited (${code}): ${hostError}`));});
createInterface({input:child.stdout}).on('line',line=>{
  const message=JSON.parse(line);if(message.type==='hello'){result.environment.native=message;return;}
  const request=pending.get(message.id);if(!request)return;pending.delete(message.id);clearTimeout(request.timer);
  if(message.error)request.reject(new Error(message.error));else request.resolve(message);
});
function request(message){return new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Native request timed out at 180 seconds'));child.kill();},180000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({...message,id})+'\n');});}
const delay=()=>new Promise(resolve=>setTimeout(resolve,0));
async function generate(voice,capture=false){
  const start=performance.now(),plan=planText(values.sentence,'enhanced'),pieces=[],fingerprints=[];
  const timings={planMs:performance.now()-start,phonemizeMs:0,tensorMs:0,inferenceMs:0,rpcMs:0,shapeMs:0,assemblyMs:0};let firstMs;
  for(let i=0;i<plan.phrases.length;i++){
    const phrase=plan.phrases[i],prepared=await prepareInputs(phrase.text,voice,1);timings.phonemizeMs+=prepared.phonemizeMs;timings.tensorMs+=prepared.tensorMs;
    const transportStart=performance.now(),feeds={},expected={};
    for(const [name,tensor] of Object.entries(prepared.feeds)){const data=Buffer.from(tensor.data.buffer,tensor.data.byteOffset,tensor.data.byteLength);expected[name]=hash(data);feeds[name]={type:tensor.type,dims:tensor.dims,base64:data.toString('base64')};}
    const native=await request({type:'infer',feeds});
    for(const name of Object.keys(expected))if(native.inputSha256[name]!==expected[name])throw new Error('Tensor byte mismatch: '+name);
    const pcmBytes=Buffer.from(native.pcm,'base64'),raw=new Float32Array(pcmBytes.buffer.slice(pcmBytes.byteOffset,pcmBytes.byteOffset+pcmBytes.byteLength));
    timings.inferenceMs+=native.inferenceMs;timings.rpcMs+=performance.now()-transportStart;fingerprints.push({text:phrase.text,tokens:prepared.tokens,sha256:expected});
    for(const tensor of Object.values(prepared.feeds))tensor.dispose();
    await delay();const shapeStart=performance.now();const pcm=shapePhrase(raw,phrase.boundary,1,i===plan.phrases.length-1);timings.shapeMs+=performance.now()-shapeStart;pieces.push(pcm);firstMs??=performance.now()-start;await delay();
  }
  const assemblyStart=performance.now();const joined=new Float32Array(pieces.reduce((n,a)=>n+a.length,0));let offset=0;for(const piece of pieces){joined.set(piece,offset);offset+=piece.length;}
  timings.assemblyMs=performance.now()-assemblyStart;const localPipelineMs=performance.now()-start;
  let peak=0,energy=0;for(const sample of joined){if(!Number.isFinite(sample))throw new Error('Non-finite shaped PCM');peak=Math.max(peak,Math.abs(sample));energy+=sample*sample;}
  if(peak<.001)throw new Error('Silent output');
  if(capture)await writeFile(resolve(directory,`${voice}.f32`),Buffer.from(joined.buffer));
  return {voice,firstMs,localPipelineMs,...timings,chunkCount:pieces.length,samples:joined.length,durationSeconds:joined.length/24000,peak,rms:Math.sqrt(energy/joined.length),fingerprints,freeMemoryBytes:os.freemem()};
}
async function configure(threads,round){const session=await request({type:'configure',threads,spinning:!values['no-spinning']});result.sessions.push({threads,round,...session});console.log('Native ready',threads,'threads',Math.round(session.loadMs)+' ms load');
  for(const voice of shuffle(voices)){result.activeRequest={kind:'warmup',round,threads,voice};const trial=await generate(voice,round===0||round===1);result.warmups.push({round,threads,...trial});delete result.activeRequest;await checkpoint();}
}
try{
  if(counts.length===1)await configure(counts[0],0);
  for(let round=1;round<=repeats;round++)for(const threads of shuffle(counts)){
    if(counts.length>1)await configure(threads,round);
    for(const voice of shuffle(voices)){result.activeRequest={kind:'measured',round,threads,voice};const trial=await generate(voice);result.trials.push({round,threads,...trial});delete result.activeRequest;
      console.log(JSON.stringify({round,threads,voice,inferenceMs:Math.round(trial.inferenceMs),localPipelineMs:Math.round(trial.localPipelineMs)}));await checkpoint();}
  }
  result.status='complete';
}catch(error){result.status='failed';result.error=error.message;throw error;}
finally{
  result.finishedAt=new Date().toISOString();result.environment.freeMemoryEnd=os.freemem();result.summary=[];
  for(const threads of counts)for(const voice of voices){const trials=result.trials.filter(t=>t.threads===threads&&t.voice===voice);if(!trials.length)continue;const totals=trials.map(t=>t.localPipelineMs).sort((a,b)=>a-b);result.summary.push({threads,voice,trials:trials.length,inferenceMedianMs:median(trials.map(t=>t.inferenceMs)),pipelineMedianMs:median(totals),pipelineP95Ms:totals[Math.ceil(totals.length*.95)-1],pipelineMinMs:totals[0],pipelineMaxMs:totals.at(-1),durationSeconds:median(trials.map(t=>t.durationSeconds)),inferenceOver1300:trials.filter(t=>t.inferenceMs>1300).length,pipelineOver2000:trials.filter(t=>t.localPipelineMs>=2000).length});}
  await checkpoint();console.log(JSON.stringify(result.summary,null,2));child.kill();for(const request of pending.values())clearTimeout(request.timer);
}

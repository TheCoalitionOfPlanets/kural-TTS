// Full HTTP response and PCM decoding; every non-200 response remains a failed trial.
import {parseArgs} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import os from 'node:os';
import './build-native.mjs';
const {decodePcm,readLimitedBody,MAX_AUDIO_BYTES}=await import('../outputs/native/pipeline.mjs');
const {values}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:4319/api/tts'},output:{type:'string',default:'outputs/benchmarks/native-http'},
  concurrency:{type:'string',default:'1,2,4'},repeats:{type:'string',default:'3'},format:{type:'string',default:'f32'},
  sentence:{type:'string',default:'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.'},
  seed:{type:'string',default:'20260909'},'enforce-gate':{type:'boolean',default:false},
}});
const counts=values.concurrency.split(',').map(Number),repeats=Number(values.repeats);
if(counts.some(n=>!Number.isInteger(n)||n<1||n>4)||new Set(counts).size!==counts.length||!Number.isInteger(repeats)||repeats<3||repeats>100||!['f32','pcm16'].includes(values.format))throw Error('Invalid benchmark configuration');
const seed=Number(values.seed);
if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('Seed must be an unsigned 32-bit integer');
let state=seed;
const shuffle=values=>{const result=[...values];for(let i=result.length-1;i>0;i--){state=(Math.imul(1664525,state)+1013904223)>>>0;const j=Math.floor(state/2**32*(i+1));[result[i],result[j]]=[result[j],result[i]];}return result;};
const voices=['Bella','Jasper','Luna','Bruno','Rosie','Hugo','Kiki','Leo'];
const directory=resolve(values.output);await mkdir(directory,{recursive:true});
const result={startedAt:new Date().toISOString(),url:values.url,sentence:values.sentence,format:values.format,speed:1,voices,repeats,concurrency:counts,seed:Number(values.seed),
  methodology:{totalMs:'HTTP request start through complete body receipt, PCM decoding and audio validation.',load:'Engine/connection warmups excluded; one warmup per voice.',cache:'Every request invokes real synthesis. No audio replay cache.',scope:'Network path is the supplied URL; a localhost measurement is not an internet benchmark.',order:'Sequential concurrency configurations; shuffled voices each round, dispatched in simultaneous groups.'},
  environment:{cpu:os.cpus()[0]?.model,logicalProcessors:os.cpus().length,freeMemoryBytes:os.freemem(),platform:os.platform(),release:os.release(),node:process.version},warmups:[],trials:[]};
const checkpoint=()=>writeFile(resolve(directory,'benchmark.json'),JSON.stringify(result,null,2)+'\n');
async function measure(voice){
  const startedAt=new Date().toISOString(),start=performance.now();let status=0,headersMs,serverTiming;
  try{
    const response=await fetch(values.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:values.sentence,voice,speed:1,format:values.format}),signal:AbortSignal.timeout(60000)});
    status=response.status;headersMs=performance.now()-start;serverTiming=response.headers.get('server-timing');
    if(!response.ok){const error=await response.text();return {voice,startedAt,status,success:false,totalMs:performance.now()-start,headersMs,error};}
    const bytes=await readLimitedBody(response,MAX_AUDIO_BYTES);
    const pcm=decodePcm(bytes,response.headers.get('x-speech-format'),Number(response.headers.get('x-speech-samples')),Number(response.headers.get('x-speech-sample-rate')));
    return {voice,startedAt,status,success:true,totalMs:performance.now()-start,headersMs,bytes:bytes.byteLength,samples:pcm.length,durationSeconds:pcm.length/24000,serverTiming};
  }catch(error){return {voice,startedAt,status,success:false,totalMs:performance.now()-start,headersMs,serverTiming,error:error.message};}
}
try{
  const health=await fetch(values.url,{signal:AbortSignal.timeout(10000)});result.engine=await health.json();
  if(!health.ok||result.engine.mode!=='native'||!result.engine.ready)throw Error('The frontend does not have a ready native service');
  for(const voice of shuffle(voices)){const trial=await measure(voice);result.warmups.push(trial);await checkpoint();if(!trial.success)throw Error('Warmup failed: '+voice+' '+trial.error);}
  for(const concurrency of counts)for(let round=1;round<=repeats;round++){
    const order=shuffle(voices);
    for(let offset=0;offset<voices.length;offset+=concurrency){
      result.active={concurrency,round,voices:order.slice(offset,offset+concurrency)};
      const trials=await Promise.all(result.active.voices.map(measure));
      for(const trial of trials){result.trials.push({concurrency,round,...trial});console.log(JSON.stringify({concurrency,round,voice:trial.voice,status:trial.status,totalMs:Math.round(trial.totalMs)}));}
      delete result.active;await checkpoint();
    }
  }
  result.status='complete';
}catch(error){result.status='failed';result.error=error.message;process.exitCode=1;}
finally{
  const median=values=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?(sorted[Math.floor(sorted.length/2)]+sorted[Math.floor((sorted.length-1)/2)])/2:null;};
  result.summary=counts.flatMap(concurrency=>voices.map(voice=>{
    const all=result.trials.filter(t=>t.concurrency===concurrency&&t.voice===voice),success=all.filter(t=>t.success),totals=success.map(t=>t.totalMs).sort((a,b)=>a-b);
    return {concurrency,voice,attempted:all.length,completed:success.length,errors:all.length-success.length,medianMs:median(totals),p95Ms:totals.length?totals[Math.ceil(totals.length*.95)-1]:null,maxMs:totals.at(-1)??null,under2000:success.filter(t=>t.totalMs<2000).length};
  }));
  result.finishedAt=new Date().toISOString();result.latencyGate={passed:result.status==='complete'&&repeats>=5&&result.trials.length===counts.length*voices.length*repeats&&result.trials.every(t=>t.success&&t.totalMs<2000),targetMs:2000,minimumRepetitions:5,errors:result.trials.filter(t=>!t.success).length,successfulOver2000:result.trials.filter(t=>t.success&&t.totalMs>=2000).length};
  await checkpoint();console.log(JSON.stringify(result.latencyGate));
  if(values['enforce-gate']&&!result.latencyGate.passed)process.exitCode=2;
}

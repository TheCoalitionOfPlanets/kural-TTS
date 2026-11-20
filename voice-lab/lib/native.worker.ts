import {LatestJobQueue} from './latest-job';
import {decodePcm,MAX_AUDIO_BYTES} from './speech-request';
import {readLimitedBody} from './http-body';
import {readFloatStream} from './float-stream';
import type {EngineInfo,GenerateRequest,SpeechConfiguration,WorkerReply} from './types';

const scope=self as unknown as {postMessage:(data:WorkerReply,transfer?:Transferable[])=>void;onmessage:((event:MessageEvent)=>void)|null};
let loading:Promise<void>|undefined;
let active:{job:string;controller:AbortController}|null=null;
// Kitten voices use /api/tts; Madhan uses /api/madhan when a GPU studio is configured.
let endpoint:'/api/tts'|'/api/madhan'|'/api/clone'='/api/tts';
const send=(data:WorkerReply)=>scope.postMessage(data);
async function initialize(info?:EngineInfo){
  send({type:'loading',progress:20,message:'Connecting to the speech service…'});
  if(!info){
    const response=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(10000)});
    const data=await response.json() as SpeechConfiguration;
    if(!response.ok||data.mode!=='native'||!data.ready)throw new Error(data.error??'Server speech is not available.');
    info=data.info;
  }
  if(!info||info.sampleRate!==24000||!info.warmed)throw new Error('The speech service is not ready.');
  send({type:'ready',info});
}
const jobs=new LatestJobQueue<GenerateRequest>(async(message,isCurrent)=>{
  if(!loading)throw new Error('The engine is not loaded.');await loading;if(!isCurrent())return;
  const controller=new AbortController();active={job:message.job,controller};
  try{
    const started=performance.now();
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:message.text,voice:message.voice,speed:message.speed,format:'f32',continuation:message.continuation}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
    if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error??'Speech generation failed. Please retry.');}
    if(endpoint==='/api/clone'){
      let index=0;
      const pcm=await readFloatStream(response,chunk=>{
        if(isCurrent())scope.postMessage({type:'chunk',job:message.job,chunk,index:index++,count:0},[chunk.buffer]);
      });
      if(isCurrent())scope.postMessage({type:'complete',job:message.job,pcm},[pcm.buffer]);
      return;
    }
    const bytes=await readLimitedBody(response,MAX_AUDIO_BYTES);
    const pcm=decodePcm(bytes,response.headers.get('x-speech-format')??'',Number(response.headers.get('x-speech-samples')),Number(response.headers.get('x-speech-sample-rate')));
    const server=Object.fromEntries([...((response.headers.get('server-timing')??'').matchAll(/([\w]+);dur=([\d.]+)/g))].map(match=>[match[1],Number(match[2])]));
    const timings=message.measure?{planMs:server.plan,phonemizeMs:server.phonemize,tensorMs:server.tensor,inferenceMs:server.inference,shapeMs:server.shape,assemblyMs:server.assembly,queueMs:server.queue,ipcMs:server.ipc,encodeMs:server.encode,serverMs:server.total,httpAndDecodeMs:performance.now()-started}:undefined;
    if(!isCurrent())return;
    const chunk=pcm.slice();scope.postMessage({type:'chunk',job:message.job,chunk,index:0,count:1},[chunk.buffer]);
    scope.postMessage({type:'complete',job:message.job,pcm,timings},[pcm.buffer]);
  }finally{if(active?.job===message.job)active=null;}
},(error,message)=>send({type:'error',job:message.job,message:error instanceof Error?error.message:'Speech generation failed.'}));
scope.onmessage=async({data})=>{
  try{
    if(data.type==='load'){if(data.endpoint==='/api/madhan'||data.endpoint==='/api/clone')endpoint=data.endpoint;loading??=initialize(data.info);await loading;}
    if(data.type==='generate'){active?.controller.abort();jobs.submit(data);}
    if(data.type==='cancel'){const running=active;if(running&&running.job===data.job)running.controller.abort();jobs.cancel(data.job);}
  }catch(error){send({type:'error',message:error instanceof Error?error.message:'The speech service could not load.'});}
};

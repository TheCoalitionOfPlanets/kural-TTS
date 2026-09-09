import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {SynthesisQueue,ServiceError} from './scheduler.mjs';

export const MAX_REQUEST_BYTES=16384;
export async function readJson(request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']??''))throw new ServiceError(415,'Use application/json.');
  if(Number(request.headers['content-length'])>MAX_REQUEST_BYTES)throw new ServiceError(413,'The request is too large.');
  const chunks=[];let size=0;
  await new Promise((resolve,reject)=>{
    const cleanup=()=>{request.off('data',data);request.off('end',end);request.off('error',error);request.off('aborted',aborted);};
    const data=chunk=>{size+=chunk.length;if(size>MAX_REQUEST_BYTES){cleanup();request.resume();reject(new ServiceError(413,'The request is too large.'));}else chunks.push(chunk);};
    const end=()=>{cleanup();resolve();};
    const error=()=>{cleanup();reject(new ServiceError(400,'The request body could not be read.'));};
    const aborted=()=>{cleanup();reject(new ServiceError(499,'Request cancelled.'));};
    request.on('data',data);request.once('end',end);request.once('error',error);request.once('aborted',aborted);
  });
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ServiceError(400,'The request contains invalid JSON.');}
}
export function encodeAudio(pcm,format){
  if(format==='f32')return Buffer.from(pcm.buffer,pcm.byteOffset,pcm.byteLength);
  const bytes=Buffer.allocUnsafe(pcm.length*2);
  for(let i=0;i<pcm.length;i++){const value=Math.max(-1,Math.min(1,pcm[i]));bytes.writeInt16LE(Math.round(value*(value<0?32768:32767)),i*2);}
  return bytes;
}
export function createSpeechServer(engine,validate,{token='',maxPending=3,maxQueueMs=2000}={}){
  const queue=new SynthesisQueue({maxPending,maxQueueMs});
  const metrics={accepted:0,completed:0,rejected:0,cancelled:0,failed:0};
  const expected=Buffer.from('Bearer '+token);
  const authorized=req=>{if(!token)return true;const supplied=Buffer.from(req.headers.authorization??'');return supplied.length===expected.length&&timingSafeEqual(supplied,expected);};
  const json=(res,status,value)=>{if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));}};
  const server=createServer({requestTimeout:10000,headersTimeout:10000,keepAliveTimeout:5000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    if(!authorized(req)){req.resume();json(res,401,{error:'Unauthorized.'});return;}
    if(req.url==='/health'&&req.method==='GET'){json(res,engine.healthy?200:503,{ready:engine.healthy,info:engine.info??null,queue:queue.state,metrics});return;}
    if(req.url!=='/v1/speech'){req.resume();json(res,404,{error:'Not found.'});return;}
    if(req.method!=='POST'){req.resume();res.setHeader('Allow','POST');json(res,405,{error:'Use POST.'});return;}
    if(!engine.healthy){req.resume();json(res,503,{error:'The speech service is not ready. Please retry.'});return;}
    const controller=new AbortController();
    const cancel=()=>{if(!res.writableEnded)controller.abort();};
    req.on('aborted',cancel);res.on('close',cancel);
    const started=performance.now();
    try{
      const input=validate(await readJson(req));const planMs=performance.now()-started;metrics.accepted++;
      const result=await queue.submit(async queueMs=>({...(await engine.synthesize(input,controller.signal)),queueMs}),controller.signal);
      if(controller.signal.aborted)throw new ServiceError(499,'Request cancelled.');
      const encodeStart=performance.now(),body=encodeAudio(result.pcm,input.format),encodeMs=performance.now()-encodeStart;
      const timings={plan:planMs,queue:result.queueMs,phonemize:result.timings.phonemizeMs,tensor:result.timings.tensorMs,inference:result.timings.inferenceMs,ipc:result.timings.ipcMs,shape:result.timings.shapeMs,assembly:result.timings.assemblyMs,encode:encodeMs,total:performance.now()-started};
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':body.length,'X-Speech-Format':input.format,'X-Speech-Samples':result.pcm.length,'X-Speech-Sample-Rate':'24000','X-Speech-Phrases':result.phrases,'Server-Timing':Object.entries(timings).map(([name,ms])=>name+';dur='+ms.toFixed(3)).join(', ')});
      res.end(body);metrics.completed++;
    }catch(error){
      if(controller.signal.aborted||error.status===499){metrics.cancelled++;return;}
      const status=error instanceof ServiceError?error.status:500;
      if(status===503){metrics.rejected++;res.setHeader('Retry-After','1');}else if(status>=500)metrics.failed++;
      json(res,status,{error:status<500?error.message:status===503?'The speech service is busy. Please try again.':'Speech generation failed. Please retry.'});
    }finally{req.off('aborted',cancel);res.off('close',cancel);}
  });
  return {server,queue,metrics};
}

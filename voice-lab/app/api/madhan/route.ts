import {MAX_AUDIO_BYTES} from '../../../lib/speech-request';
import {BodyTooLargeError,readLimitedBody} from '../../../lib/http-body';

export const dynamic='force-dynamic';
export const maxDuration=60;
const MODEL='madhan-6',MAX_TEXT=400,MAX_REQUEST_BYTES=8192;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});

/** Optional GPU studio (kural-3000 Voice Studio) that runs Madhan server-side; unset keeps browser inference. */
function studio(){
  const value=process.env.KURAL_MADHAN_URL;if(!value)return null;
  const url=new URL(value),local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||(!local&&url.protocol!=='https:')||(local&&!['http:','https:'].includes(url.protocol)))throw new Error('Invalid Madhan studio configuration.');
  return url;
}
const call=(base:URL,path:string,signal:AbortSignal,init:RequestInit={})=>fetch(new URL(path,base),{...init,cache:'no-store',redirect:'error',signal});

/** Extract mono 24 kHz IEEE-float samples from the studio's unmodified WAV. */
function floatSamples(bytes:ArrayBuffer):ArrayBuffer{
  const view=new DataView(bytes),tag=(offset:number)=>String.fromCharCode(...new Uint8Array(bytes,offset,4));
  if(bytes.byteLength<12||tag(0)!=='RIFF'||tag(8)!=='WAVE')throw new Error('Invalid WAV.');
  let format=0,channels=0,rate=0,bits=0;
  for(let offset=12;offset+8<=bytes.byteLength;){
    const id=tag(offset),size=view.getUint32(offset+4,true),start=offset+8;
    if(start+size>bytes.byteLength)throw new Error('Invalid WAV.');
    if(id==='fmt '){format=view.getUint16(start,true);channels=view.getUint16(start+2,true);rate=view.getUint32(start+4,true);bits=view.getUint16(start+14,true);if(format===0xfffe&&size>=26)format=view.getUint16(start+24,true);}
    if(id==='data'){
      if(format!==3||channels!==1||rate!==24000||bits!==32||size%4)throw new Error('Unsupported WAV.');
      return bytes.slice(start,start+size);
    }
    offset=start+size+(size&1);
  }
  throw new Error('Invalid WAV.');
}

export async function GET(request:Request){
  if(!process.env.KURAL_MADHAN_URL)return json({mode:'browser'});
  try{
    const started=performance.now();
    const response=await call(studio()!,'/api/status',AbortSignal.any([request.signal,AbortSignal.timeout(5000)]));
    const data=JSON.parse(new TextDecoder().decode(await readLimitedBody(response,16384)));
    if(!response.ok||data.state!=='ready'||!data.models?.some((model:{name?:string})=>model.name===MODEL))return json({mode:'native',error:'The Madhan GPU studio is starting. Please retry.'},503);
    return json({mode:'native',ready:true,info:{model:MODEL,revision:'studio',provider:'Server GPU · '+String(data.device??'unknown'),threads:1,sampleRate:24000,loadMs:performance.now()-started,cached:true,warmed:true}});
  }catch{return json({mode:'native',error:'The Madhan GPU studio could not be reached. Please retry.'},503);}
}

export async function POST(request:Request){
  const origin=request.headers.get('origin');
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==new URL(request.url).origin))return json({error:'Cross-origin speech requests are not allowed.'},403);
  if(!process.env.KURAL_MADHAN_URL)return json({error:'Server speech is not enabled.'},503);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return json({error:'Use application/json.'},415);
  let text:string;
  try{
    const body=JSON.parse(new TextDecoder().decode(await readLimitedBody(request,MAX_REQUEST_BYTES))) as {text?:unknown}|null;
    if(typeof body?.text!=='string'||!body.text.trim()||body.text.length>MAX_TEXT)throw new Error('Provide 1 to '+MAX_TEXT+' characters of text.');
    text=body.text.trim();
  }catch(error){return json({error:error instanceof SyntaxError?'Invalid JSON.':error instanceof Error?error.message:'Invalid speech request.'},error instanceof BodyTooLargeError?413:400);}

  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(55000)]),wait=()=>new Promise(done=>setTimeout(done,250));
  let base:URL|undefined,job:string|undefined;
  try{
    const studioUrl=studio()!;base=studioUrl;
    const started=performance.now();
    // A stopped take keeps the studio busy (409) until its current model call ends.
    for(;;){
      const response=await call(studioUrl,'/api/generate',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,model:MODEL})});
      const data=await response.json() as {id?:string;detail?:string};
      if(response.status===202&&typeof data.id==='string'&&/^[a-f0-9]{32}$/.test(data.id)){job=data.id;break;}
      if(response.status!==409&&response.status!==503)return json({error:data.detail??'Speech generation failed. Please retry.'},502);
      await wait();
    }
    let status:{status?:string;message?:string;audio_url?:string};
    for(;;){
      status=await (await call(studioUrl,'/api/jobs/'+job,signal)).json();
      if(status.status!=='queued'&&status.status!=='running')break;
      await wait();
    }
    const finished=job;job=undefined;
    if(status.status!=='done'||status.audio_url!=='/api/audio/'+finished)return json({error:status.message??'Speech generation failed. Please retry.'},502);
    const audio=await call(studioUrl,status.audio_url,signal);
    if(!audio.ok)return json({error:'The studio audio could not be read.'},502);
    const pcm=floatSamples(await readLimitedBody(audio,MAX_AUDIO_BYTES+4096));
    return new Response(pcm,{status:200,headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':String(pcm.byteLength),'X-Speech-Format':'f32','X-Speech-Samples':String(pcm.byteLength/4),'X-Speech-Sample-Rate':'24000','Server-Timing':'total;dur='+(performance.now()-started).toFixed(3)}});
  }catch{return json({error:'The Madhan GPU studio could not finish this request. Please retry.'},502);}
  finally{if(job&&base)void call(base,'/api/jobs/'+job,AbortSignal.timeout(5000),{method:'DELETE'}).catch(()=>{});}
}

import {BodyTooLargeError,readLimitedBody} from '../../../lib/http-body';
import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {QWEN_MODEL_URL,QWEN_VOICES} from '../../../lib/qwen-source.mjs';

export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
function backend(){
  const value=process.env.KURAL_CLONE_URL;if(!value)return null;
  const url=new URL(value),token=process.env.KURAL_CLONE_TOKEN??'';
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||(!local&&(url.protocol!=='https:'||token.length<32))||(local&&!['http:','https:'].includes(url.protocol)))throw new Error('Invalid clone service configuration.');
  const headers:Record<string,string>=token?{Authorization:'Bearer '+token}:{};
  return {url,headers};
}
export async function GET(request:Request){
  const url=new URL(request.url);
  const voice=url.searchParams.get('voice');
  if(voice!==null&&voice!=='voice-2')return json({error:'Unknown browser voice.'},404);
  const reference=voice==='voice-2'
    ?process.env.KURAL_QWEN_BROWSER_REFERENCE_2
    :process.env.KURAL_QWEN_BROWSER_REFERENCE;
  const host=request.headers.get('host')??url.host;
  const origin=request.headers.get('origin');
  const localReference=reference&&/^127\.0\.0\.1(?::\d+)?$|^localhost(?::\d+)?$|^\[::1\](?::\d+)?$/.test(host);
  const hosted=process.env.KURAL_QWEN_BROWSER_HOSTED==='1';
  const sameOrigin=!['cross-site','same-site'].includes(request.headers.get('sec-fetch-site')??'')&&(!origin||origin===url.protocol+'//'+host);
  const browserClone=(localReference||(hosted&&process.env.HF_TOKEN))&&sameOrigin;
  if(url.searchParams.has('reference')){
    if(!browserClone)return json({error:'The browser voice profile is unavailable.'},404);
    try{
      if(!localReference){
        const profile=voice==='voice-2'?QWEN_VOICES.kavi:QWEN_VOICES.madhan;
        const response=await fetch(`https://huggingface.co/${profile.repo}/resolve/${profile.revision}/reference.json`,{headers:{Authorization:'Bearer '+process.env.HF_TOKEN},cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(20000)])});
        if(!response.ok){await response.body?.cancel();throw new Error('Unavailable profile');}
        const bytes=await readLimitedBody(response,profile.bytes);
        if(bytes.byteLength!==profile.bytes||createHash('sha256').update(new Uint8Array(bytes)).digest('hex')!==profile.sha256)throw new Error('Invalid profile');
        return new Response(bytes,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}});
      }
      const file=await open(reference,'r');
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>2_600_000)throw new Error('Invalid profile size');
        const bytes=new Uint8Array(stat.size);
        const {bytesRead}=await file.read(bytes);
        if(bytesRead!==bytes.length)throw new Error('Incomplete profile');
        return new Response(bytes,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}});
      }finally{await file.close();}
    }catch{return json({error:'The browser voice profile could not load.'},503);}
  }
  if(browserClone)return json({mode:'browser',browserClone:true,...(!localReference?{modelBaseUrl:QWEN_MODEL_URL}:{})});
  if(hosted)return json({mode:'browser',error:'The browser voices are unavailable. Please try again later.'},503);
  if(voice==='voice-2')return json({error:'Kavi is unavailable.'},404);
  if(!process.env.KURAL_CLONE_URL)return json({mode:'browser'});
  try{
    const config=backend()!;
    const response=await fetch(new URL('/v1/health',config.url),{headers:config.headers,cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)])});
    if(!response.ok){await response.body?.cancel();throw new Error('unavailable');}
    const data=JSON.parse(new TextDecoder().decode(await readLimitedBody(response,16384)));
    if(data.status!=='ok'||data.mode!=='single'||data.kural_float32!==true||!['cpu','cuda'].includes(data.kural_device)||!Number.isSafeInteger(data.kural_threads)||data.kural_threads<1||data.kural_threads>256)throw new Error('incompatible service');
    return json({mode:'native',ready:true,info:{model:'Qwen3-TTS 0.6B Base · full reference',revision:'ef339be',provider:'Native Qwen '+data.kural_device.toUpperCase(),threads:data.kural_threads,sampleRate:24000,loadMs:0,cached:true,warmed:true,streaming:true,naturalPaceOnly:true}});
  }catch{return json({mode:'native',error:'The cloned voice is starting or unavailable. Please retry.'},503);}
}
export async function POST(request:Request){
  const origin=request.headers.get('origin');
  const url=new URL(request.url),expectedOrigin=url.protocol+'//'+(request.headers.get('host')??url.host);
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==expectedOrigin))return json({error:'Cross-origin speech requests are not allowed.'},403);
  if(!process.env.KURAL_CLONE_URL)return json({error:'Cloned speech is not enabled.'},503);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return json({error:'Use application/json.'},415);
  let text:string;
  try{
    const data=JSON.parse(new TextDecoder().decode(await readLimitedBody(request,8192)));
    if(!data||typeof data.text!=='string'||!data.text.trim()||data.text.length>400||/[\[\]\x00-\x08\x0b\x0c\x0e-\x1f]/.test(data.text)||data.voice!=='Madhan'||data.speed!==1||(data.format!==undefined&&data.format!=='f32'))throw new Error('Use up to 400 characters, Madhan voice, and natural speed.');
    text=data.text;
  }catch(error){return json({error:error instanceof Error?error.message:'Invalid speech request.'},error instanceof BodyTooLargeError?413:400);}
  const controller=new AbortController();
  try{
    const config=backend()!;
    const response=await fetch(new URL('/v1/tts/stream',config.url),{method:'POST',headers:{...config.headers,'Content-Type':'application/json'},body:JSON.stringify({text,language:'English',temperature:.7,rep_penalty:1.05,seed:42,chunk_frames:10,speed:1,volume:1,response_format:'pcm'}),cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,request.signal,AbortSignal.timeout(55000)])});
    if(!response.ok){await response.body?.cancel();return json({error:'Cloned speech could not start. Please retry.'},response.status===503?503:502);}
    if(response.headers.get('x-sample-format')!=='f32le'||response.headers.get('x-sample-rate')!=='24000'||response.headers.get('x-channels')!=='1'||!response.body){await response.body?.cancel();throw new Error('invalid audio');}
    const reader=response.body.getReader();let bytes=0;
    const body=new ReadableStream<Uint8Array>({
      async pull(stream){
        try{
          const result=await reader.read();
          if(result.done){if(!bytes||bytes%4)throw new Error('Incomplete clone audio.');reader.releaseLock();stream.close();return;}
          bytes+=result.value.length;if(bytes>24000*31*4)throw new Error('Clone audio exceeded its limit.');
          stream.enqueue(result.value);
        }catch(error){controller.abort();await reader.cancel().catch(()=>{});stream.error(error);}
      },
      async cancel(){controller.abort();await reader.cancel().catch(()=>{});}
    });
    return new Response(body,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store, no-transform','X-Content-Type-Options':'nosniff','X-Speech-Format':'f32','X-Speech-Sample-Rate':'24000','X-Speech-Streaming':'1'}});
  }catch{controller.abort();return json({error:'Cloned speech could not finish. Please retry.'},502);}
}

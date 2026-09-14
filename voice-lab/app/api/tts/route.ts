import {parseSpeechRequest,MAX_REQUEST_BYTES,MAX_AUDIO_BYTES} from '../../../lib/speech-request';
import {BodyTooLargeError,readLimitedBody} from '../../../lib/http-body';

export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});

function backend(){
  const value=process.env.KURAL_NATIVE_URL;if(!value)return null;
  const url=new URL(value),token=process.env.KURAL_NATIVE_TOKEN??'';
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||(!local&&url.protocol!=='https:')||(local&&!['http:','https:'].includes(url.protocol))||(!local&&token.length<32))throw new Error('Invalid native service configuration.');
  const headers:Record<string,string>=token?{Authorization:'Bearer '+token}:{};
  return {url,headers};
}
export async function GET(request:Request){
  if(!process.env.KURAL_NATIVE_URL)return json({mode:'browser'});
  try{
    const config=backend()!;
    const response=await fetch(new URL('/health',config.url),{headers:config.headers,cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)])});
    if(!response.ok){await response.body?.cancel();return json({mode:'native',error:'The speech service is starting or unavailable. Please retry.'},503);}
    const data=JSON.parse(new TextDecoder().decode(await readLimitedBody(response,16384)));
    if(!data.ready||!data.info)return json({mode:'native',error:'The speech service is starting. Please retry.'},503);
    return json({mode:'native',ready:true,info:data.info});
  }catch{return json({mode:'native',error:'The speech service could not be reached. Please retry.'},503);}
}
export async function POST(request:Request){
  const origin=request.headers.get('origin');
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==new URL(request.url).origin))return json({error:'Cross-origin speech requests are not allowed.'},403);
  if(!process.env.KURAL_NATIVE_URL)return json({error:'Server speech is not enabled.'},503);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return json({error:'Use application/json.'},415);
  if(Number(request.headers.get('content-length'))>MAX_REQUEST_BYTES)return json({error:'The request is too large.'},413);
  let body;
  try{
    const parsed=parseSpeechRequest(JSON.parse(new TextDecoder().decode(await readLimitedBody(request,MAX_REQUEST_BYTES))));
    body=JSON.stringify({text:parsed.text,voice:parsed.voice,speed:parsed.speed,format:parsed.format,continuation:parsed.continuation});
  }catch(error){return json({error:error instanceof SyntaxError?'Invalid JSON.':error instanceof Error?error.message:'Invalid speech request.'},error instanceof BodyTooLargeError?413:400);}
  try{
    const config=backend()!,started=performance.now();
    const response=await fetch(new URL('/v1/speech',config.url),{method:'POST',headers:{...config.headers,'Content-Type':'application/json'},body,cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(55000)])});
    if(!response.ok){await response.body?.cancel();return json({error:response.status===503?'The speech service is busy. Please try again.':'Speech generation failed. Please retry.'},response.status===503?503:502);}
    const length=Number(response.headers.get('content-length'));
    if(response.headers.get('content-type')!=='application/octet-stream'||!Number.isSafeInteger(length)||length<=0||length>MAX_AUDIO_BYTES){await response.body?.cancel();return json({error:'The speech service returned an invalid response.'},502);}
    const headers=new Headers({'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    for(const name of ['content-length','x-speech-format','x-speech-samples','x-speech-sample-rate','x-speech-phrases']){const value=response.headers.get(name);if(value)headers.set(name,value);}
    headers.set('Server-Timing',(response.headers.get('server-timing')??'')+', proxy_headers;dur='+(performance.now()-started).toFixed(3));
    return new Response(response.body,{status:200,headers});
  }catch{return json({error:'The speech service could not finish this request. Please retry.'},502);}
}

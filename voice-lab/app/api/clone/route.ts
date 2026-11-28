import {readLimitedBody} from '../../../lib/http-body';
import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {QWEN_VOICES,qwenModelUrl,qwenVoice} from '../../../lib/qwen-source.mjs';

export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
async function readProfileFile(path:string,limit:number){
  const file=await open(path,'r');
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.size>limit)throw new Error('Invalid profile size');
    const bytes=new Uint8Array(stat.size);
    const {bytesRead}=await file.read(bytes);
    if(bytesRead!==bytes.length)throw new Error('Incomplete profile');
    return bytes;
  }finally{await file.close();}
}
async function readHostedProfile(profile:typeof QWEN_VOICES.kavi.profile,source:string|undefined,signal:AbortSignal){
  let bytes:Uint8Array<ArrayBuffer>;
  if(source&&isAbsolute(source)){
    bytes=await readProfileFile(source,profile.bytes);
  }else{
    const options:RequestInit={cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])};
    let url:string;
    if(source){
      const privateUrl=new URL(source);
      if(privateUrl.protocol!=='https:'||privateUrl.username||privateUrl.password||privateUrl.hash)throw new Error('Invalid profile source');
      url=privateUrl.href;
      options.redirect='error';
    }else{
      url=`https://huggingface.co/${profile.repo}/resolve/${profile.revision}/reference.json`;
    }
    const response=await fetch(url,options);
    if(!response.ok){await response.body?.cancel();throw new Error('Unavailable profile');}
    bytes=new Uint8Array(await readLimitedBody(response,profile.bytes));
  }
  if(bytes.byteLength!==profile.bytes||createHash('sha256').update(bytes).digest('hex')!==profile.sha256)throw new Error('Invalid profile');
  return bytes;
}
export async function GET(request:Request){
  const url=new URL(request.url);
  const key=url.searchParams.get('voice');
  const voice=qwenVoice(key);
  if(!voice)return json({error:'Unknown browser voice.'},404);
  const reference=key==='madhan'?process.env.KURAL_QWEN_BROWSER_REFERENCE:process.env.KURAL_QWEN_BROWSER_REFERENCE_2;
  const source=key==='madhan'?process.env.KURAL_QWEN_MADHAN_PROFILE:process.env.KURAL_QWEN_KAVI_PROFILE;
  const host=request.headers.get('host')??url.host;
  const origin=request.headers.get('origin');
  const localReference=reference&&/^127\.0\.0\.1(?::\d+)?$|^localhost(?::\d+)?$|^\[::1\](?::\d+)?$/.test(host)?reference:undefined;
  // On unless set to 0: the bundles and profiles are public, and Vercel ignores `env` in vercel.json.
  const hosted=process.env.KURAL_QWEN_BROWSER_HOSTED!=='0';
  const sameOrigin=!['cross-site','same-site'].includes(request.headers.get('sec-fetch-site')??'')&&(!origin||origin===url.protocol+'//'+host);
  const browserClone=(localReference||hosted)&&sameOrigin;
  if(url.searchParams.has('reference')){
    if(!browserClone)return json({error:'The browser voice profile is unavailable.'},404);
    try{
      const bytes=localReference
        ?await readProfileFile(localReference,2_600_000)
        :await readHostedProfile(voice.profile,source,request.signal);
      return new Response(bytes,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}});
    }catch{return json({error:'The browser voice profile could not load.'},503);}
  }
  if(browserClone)return json({mode:'browser',browserClone:true,...(!localReference?{modelBaseUrl:qwenModelUrl(voice)}:{})});
  if(hosted)return json({mode:'browser',error:'The browser voices are unavailable. Please try again later.'},503);
  return json({error:`${voice.label} is unavailable.`},404);
}

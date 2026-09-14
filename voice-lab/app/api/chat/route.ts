import {readLimitedBody} from '../../../lib/speech-request';

export const dynamic='force-dynamic';
export const maxDuration=60;

const GROQ_URL='https://api.groq.com/openai/v1/chat/completions';
const MAX_REQUEST_BYTES=8192;
const MAX_PROMPT=1500;
const SYSTEM='You are a warm, concise voice assistant. Every reply is spoken aloud by a text-to-speech engine, so write plain conversational English only: no markdown, no headings, no bullet lists, no emoji, no code blocks and no symbols such as asterisks or hashes. Use ordinary sentences and normal punctuation, spell out anything that would look odd when read aloud, and keep the answer under about 110 words unless the question truly needs more.';

const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const encoder=new TextEncoder();
const line=(value:unknown)=>encoder.encode(JSON.stringify(value)+'\n');
/** Markdown markers and typographic dashes read badly aloud, and a single
 * character replacement is safe even when a word is split across two deltas. */
const speakable=(text:string)=>text.replace(/[*`#]/g,'').replace(/[\u2010-\u2013]/g,'-').replace(/\u00a0/g,' ').replace(/\r/g,'');

export async function POST(request:Request){
  const origin=request.headers.get('origin');
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==new URL(request.url).origin))return json({error:'Cross-origin requests are not allowed.'},403);
  const key=process.env.GROQ_API_KEY?.trim();
  if(!key)return json({error:'The assistant is not configured. Add GROQ_API_KEY to your environment.'},503);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return json({error:'Use application/json.'},415);
  if(Number(request.headers.get('content-length'))>MAX_REQUEST_BYTES)return json({error:'The request is too large.'},413);

  let prompt:string;
  try{
    const body=JSON.parse(new TextDecoder().decode(await readLimitedBody(request,MAX_REQUEST_BYTES))) as {prompt?:unknown};
    if(typeof body.prompt!=='string'||!body.prompt.trim())throw new Error('Write something to ask first.');
    if(body.prompt.length>MAX_PROMPT)throw new Error('Please use 1,500 characters or fewer.');
    prompt=body.prompt.trim();
  }catch(error){return json({error:error instanceof Error?error.message:'Invalid request.'},400);}

  const model=process.env.GROQ_MODEL?.trim()||'openai/gpt-oss-120b';
  let upstream:Response;
  try{
    upstream=await fetch(GROQ_URL,{
      method:'POST',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({
        model,
        messages:[{role:'system',content:SYSTEM},{role:'user',content:prompt}],
        stream:true,temperature:.7,max_tokens:400,
        // Long deliberation would stall the first spoken phrase.
        ...model.includes('gpt-oss')?{reasoning_effort:'low'}:{},
      }),
      // This runtime's fetch rejects redirect:'error'; a redirect fails the ok check below.
      cache:'no-store',redirect:'manual',
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(45000)]),
    });
  }catch(error){console.error('[chat] Groq request failed:',error);return json({error:'The assistant could not be reached. Please retry.'},502);}
  if(!upstream.ok||!upstream.body){
    console.error('[chat] Groq responded '+upstream.status+':',(await upstream.text().catch(()=>'')).slice(0,500));
    return json({error:upstream.status===429?'The assistant is busy right now. Please retry in a moment.':upstream.status===401||upstream.status===403?'The assistant rejected the configured API key.':'The assistant could not answer. Please retry.'},upstream.status===429?429:502);
  }

  const reader=upstream.body.getReader(),decoder=new TextDecoder();
  const stream=new ReadableStream<Uint8Array>({
    async pull(controller){
      let buffer='';
      try{
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          buffer+=decoder.decode(value,{stream:true});
          let index;
          while((index=buffer.indexOf('\n'))>=0){
            const raw=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);
            if(!raw.startsWith('data:'))continue;
            const payload=raw.slice(5).trim();
            if(payload==='[DONE]'){controller.close();return;}
            let delta='';
            try{delta=(JSON.parse(payload) as {choices?:{delta?:{content?:string}}[]}).choices?.[0]?.delta?.content??'';}
            catch{continue;}
            // Send each token the moment it lands so speech can start early.
            const spoken=delta&&speakable(delta);
            if(spoken)controller.enqueue(line({delta:spoken}));
          }
        }
        controller.close();
      }catch{
        try{controller.enqueue(line({error:'The answer stopped early. Please retry.'}));}catch{/* The client may have gone away. */}
        controller.close();
      }
    },
    cancel(){void reader.cancel();},
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'}});
}

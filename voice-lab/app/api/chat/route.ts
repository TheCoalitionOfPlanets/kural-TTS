import {BodyTooLargeError,readLimitedBody} from '../../../lib/http-body';

export const dynamic='force-dynamic';
export const maxDuration=60;

const OPENROUTER_URL='https://openrouter.ai/api/v1/chat/completions';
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
  const url=new URL(request.url);
  const expectedOrigin=url.protocol+'//'+(request.headers.get('host')??url.host);
  if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==expectedOrigin))return json({error:'Cross-origin requests are not allowed.'},403);
  const key=process.env.OPENROUTER_API_KEY?.trim();
  if(!key)return json({error:'The assistant is unavailable. Please try again later.'},503);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return json({error:'Use application/json.'},415);
  if(Number(request.headers.get('content-length'))>MAX_REQUEST_BYTES)return json({error:'The request is too large.'},413);

  let prompt:string;
  try{
    const body=JSON.parse(new TextDecoder().decode(await readLimitedBody(request,MAX_REQUEST_BYTES))) as {prompt?:unknown}|null;
    if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('Provide a question.');
    if(typeof body.prompt!=='string'||!body.prompt.trim())throw new Error('Write something to ask first.');
    if(body.prompt.length>MAX_PROMPT)throw new Error('Please use 1,500 characters or fewer.');
    prompt=body.prompt.trim();
  }catch(error){return json({error:error instanceof SyntaxError?'Invalid JSON.':error instanceof Error?error.message:'Invalid request.'},error instanceof BodyTooLargeError?413:400);}

  const model=process.env.OPENROUTER_MODEL?.trim()||'google/gemini-3.1-flash-lite';
  const controller=new AbortController();
  let upstream:Response;
  try{
    upstream=await fetch(OPENROUTER_URL,{
      method:'POST',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','HTTP-Referer':'https://kural-tts.vercel.app','X-OpenRouter-Title':'Kural TTS'},
      body:JSON.stringify({
        model,
        messages:[{role:'system',content:SYSTEM},{role:'user',content:prompt}],
        stream:true,temperature:.7,max_tokens:512,
        // Long deliberation would stall the first spoken phrase.
        reasoning:{effort:'minimal',exclude:true},
        provider:{sort:'latency',allow_fallbacks:true},
      }),
      // This runtime's fetch rejects redirect:'error'; a redirect fails the ok check below.
      cache:'no-store',redirect:'manual',
      signal:AbortSignal.any([request.signal,controller.signal,AbortSignal.timeout(45000)]),
    });
  }catch{console.error('[chat] OpenRouter request failed');return json({error:'The assistant could not be reached. Please retry.'},502);}
  if(!upstream.ok||!upstream.body){
    console.error('[chat] OpenRouter responded '+upstream.status);
    await upstream.body?.cancel();
    return json({error:upstream.status===429?'The assistant is busy right now. Please retry in a moment.':'The assistant could not answer. Please retry.'},upstream.status===429?429:upstream.status===402?503:502);
  }

  const reader=upstream.body.getReader(),decoder=new TextDecoder();
  let cancelled=false,buffer='',size=0;
  const data:string[]=[];
  const stream=new ReadableStream<Uint8Array>({
    async pull(output){
      try{
        while(true){
          if(cancelled)return;
          let index;
          while((index=buffer.indexOf('\n'))>=0){
            const raw=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);
            if(raw){if(raw.startsWith('data:'))data.push(raw.slice(5).replace(/^ /,''));continue;}
            if(!data.length)continue;
            const payload=data.join('\n').trim();data.length=0;
            if(!payload)continue;
            if(payload==='[DONE]'){
              output.enqueue(line({done:true}));output.close();
              await reader.cancel().catch(()=>{});reader.releaseLock();return;
            }
            const event=JSON.parse(payload) as {error?:unknown;choices?:{delta?:{content?:unknown};finish_reason?:string}[]};
            const choice=event.choices?.[0];
            if(event.error||choice?.finish_reason==='error')throw new Error('OpenRouter reported a streaming error.');
            if(choice?.finish_reason==='length'||choice?.finish_reason==='content_filter')throw new Error('OpenRouter did not complete the answer.');
            const delta=choice?.delta?.content;
            // Send each token the moment it lands so speech can start early.
            const spoken=typeof delta==='string'&&speakable(delta);
            if(spoken){output.enqueue(line({delta:spoken}));return;}
          }
          const {done,value}=await reader.read();
          if(cancelled)return;
          if(done)throw new Error('OpenRouter stopped before completing the answer.');
          size+=value.byteLength;
          if(size>131072)throw new Error('OpenRouter stream exceeded its size limit.');
          buffer+=decoder.decode(value,{stream:true});
        }
      }catch{
        if(!cancelled){output.enqueue(line({error:'The answer stopped early. Please retry.'}));output.close();}
        await reader.cancel().catch(()=>{});
        reader.releaseLock();
      }
    },
    cancel(){cancelled=true;controller.abort();return reader.cancel().catch(()=>{});},
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'}});
}

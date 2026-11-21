import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {QWEN_MODEL_URL,QWEN_VOICES} from '../lib/qwen-source.mjs';

await build({entryPoints:['app/api/clone/route.ts'],outfile:'outputs/native/clone-route-test.mjs',bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent'});
const {GET,POST}=await import('../outputs/native/clone-route-test.mjs');
const make=(body={text:'My appointment is tomorrow.',voice:'Madhan',speed:1})=>new Request('https://kural.example/api/clone',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function configure(t,value='http://127.0.0.1:7864/'){
  const previous=process.env.KURAL_CLONE_URL;
  if(value===null)delete process.env.KURAL_CLONE_URL;else process.env.KURAL_CLONE_URL=value;
  t.after(()=>{if(previous===undefined)delete process.env.KURAL_CLONE_URL;else process.env.KURAL_CLONE_URL=previous;});
}
const headers={'X-Sample-Format':'f32le','X-Sample-Rate':'24000','X-Channels':'1'};
function hosted(t,settings={}){
  for(const [name,value] of Object.entries({KURAL_QWEN_BROWSER_HOSTED:'1',HF_TOKEN:'test-private-hf-token',...settings})){
    const previous=process.env[name];
    if(value===null)delete process.env[name];else process.env[name]=value;
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous;});
  }
}
test('hosted Madhan and Kavi use browser inference without exposing the HF credential',async t=>{
  hosted(t);
  for(const query of ['', '?voice=voice-2']){
    const response=await GET(new Request('https://kural-tts.vercel.app/api/clone'+query));
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{mode:'browser',browserClone:true,modelBaseUrl:QWEN_MODEL_URL});
  }
  delete process.env.HF_TOKEN;
  const missing=await GET(new Request('https://kural-tts.vercel.app/api/clone'));
  assert.equal(missing.status,503);assert.equal((await missing.json()).browserClone,undefined);
});
test('hosted voices use private file or HTTPS sources with no HF token',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'kural-hosted-profile-'));
  t.after(()=>rm(folder,{recursive:true}));
  const file=join(folder,'madhan.json');
  await writeFile(file,Buffer.alloc(QWEN_VOICES.madhan.bytes));
  const signedUrl='https://profiles.example/kavi.json?signature=private-signature';
  hosted(t,{HF_TOKEN:null,KURAL_QWEN_MADHAN_PROFILE:file,KURAL_QWEN_KAVI_PROFILE:signedUrl});
  const upstream=t.mock.method(globalThis,'fetch',async()=>new Response('corrupted'));
  const endpoint='https://kural-tts.vercel.app/api/clone';
  for(const query of ['', '?voice=voice-2']){
    assert.deepEqual(await(await GET(new Request(endpoint+query))).json(),
      {mode:'browser',browserClone:true,modelBaseUrl:QWEN_MODEL_URL});
  }
  assert.equal((await GET(new Request(endpoint+'?reference=1'))).status,503);
  assert.equal(upstream.mock.callCount(),0);
  const httpResponse=await GET(new Request(endpoint+'?voice=voice-2&reference=1'));
  assert.equal(httpResponse.status,503);
  assert.doesNotMatch(await httpResponse.text(),/private-signature/);
  assert.equal(upstream.mock.callCount(),1);
  const [url,options]=upstream.mock.calls[0].arguments;
  assert.equal(url,signedUrl);
  assert.equal(options.headers,undefined);
  assert.equal(options.redirect,'error');
  assert.equal((await GET(new Request(endpoint+'?voice=voice-2&reference=1',{
    headers:{'Sec-Fetch-Site':'cross-site'}
  }))).status,404);
  process.env.KURAL_QWEN_KAVI_PROFILE='http://profiles.example/kavi.json';
  assert.equal((await GET(new Request(endpoint+'?voice=voice-2&reference=1'))).status,503);
  assert.equal(upstream.mock.callCount(),1);
});
test('hosted profile requests pin each private repo, enforce integrity, and reject cross-site reads',async t=>{
  hosted(t);
  const upstream=t.mock.method(globalThis,'fetch',async()=>new Response('corrupted'));
  for(const [query,profile] of [['',QWEN_VOICES.madhan],['&voice=voice-2',QWEN_VOICES.kavi]]){
    const response=await GET(new Request('https://kural-tts.vercel.app/api/clone?reference=1'+query));
    assert.equal(response.status,503);
    const [url,options]=upstream.mock.calls.at(-1).arguments;
    assert.equal(url,`https://huggingface.co/${profile.repo}/resolve/${profile.revision}/reference.json`);
    assert.equal(options.headers.Authorization,'Bearer test-private-hf-token');
    assert.doesNotMatch(await response.text(),/test-private-hf-token/);
  }
  const calls=upstream.mock.callCount();
  for(const headers of [{Origin:'https://other.example'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'}]){
    assert.equal((await GET(new Request('https://kural-tts.vercel.app/api/clone?reference=1',{headers}))).status,404);
  }
  assert.equal(upstream.mock.callCount(),calls);
});
test('clone stays optional and requires compatible ready native service',async t=>{
  configure(t,null);assert.deepEqual(await(await GET(make())).json(),{mode:'browser'});
  process.env.KURAL_CLONE_URL='http://127.0.0.1:7864/';
  t.mock.method(globalThis,'fetch',async()=>Response.json({status:'ok',mode:'single',kural_float32:true,kural_device:'cpu',kural_threads:6}));
  const body=await(await GET(make())).json();
  assert.equal(body.info.streaming,true);assert.equal(body.info.naturalPaceOnly,true);
  assert.equal(body.info.threads,6);assert.equal(body.info.provider,'Native Qwen CPU');
});
test('the browser clone profile is served only to a loopback, same-origin client',async t=>{
  const previous=process.env.KURAL_QWEN_BROWSER_REFERENCE;
  const previousSecond=process.env.KURAL_QWEN_BROWSER_REFERENCE_2;
  const folder=await mkdtemp(join(tmpdir(),'kural-browser-reference-'));
  t.after(async()=>{
    if(previous===undefined)delete process.env.KURAL_QWEN_BROWSER_REFERENCE;
    else process.env.KURAL_QWEN_BROWSER_REFERENCE=previous;
    if(previousSecond===undefined)delete process.env.KURAL_QWEN_BROWSER_REFERENCE_2;
    else process.env.KURAL_QWEN_BROWSER_REFERENCE_2=previousSecond;
    await rm(folder,{recursive:true});
  });
  const file=join(folder,'profile.json');
  const data={transcript:'Test profile',pcm:'fake'};
  await writeFile(file,JSON.stringify(data));
  process.env.KURAL_QWEN_BROWSER_REFERENCE=file;
  delete process.env.KURAL_QWEN_BROWSER_REFERENCE_2;
  const local='http://127.0.0.1:3006/api/clone';
  assert.equal((await GET(new Request(local+'?voice=voice-2'))).status,404);
  assert.deepEqual(await (await GET(new Request(local))).json(),{mode:'browser',browserClone:true});
  const profile=await GET(new Request(local+'?reference=1'));
  assert.equal(profile.headers.get('cache-control'),'no-store');
  assert.equal(profile.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.deepEqual(await profile.json(),data);
  for(const headers of [{Origin:'https://example.com'},{'Sec-Fetch-Site':'same-site'},{Host:'example.com'}]){
    assert.equal((await GET(new Request(local+'?reference=1',{headers}))).status,404);
  }
  const second=join(folder,'voice-2.json');
  const secondData={transcript:'Second profile',pcm:'different'};
  await writeFile(second,JSON.stringify(secondData));
  process.env.KURAL_QWEN_BROWSER_REFERENCE_2=second;
  assert.deepEqual(await (await GET(new Request(local+'?voice=voice-2'))).json(),{mode:'browser',browserClone:true});
  assert.deepEqual(await (await GET(new Request(local+'?voice=voice-2&reference=1'))).json(),secondData);
  assert.deepEqual(await (await GET(new Request(local+'?reference=1'))).json(),data);
  assert.equal((await GET(new Request(local+'?voice=other&reference=1'))).status,404);
});
test('proxy forwards raw chunks immediately with the approved recipe',async t=>{
  configure(t);let write,upstream;
  t.mock.method(globalThis,'fetch',async(input,options)=>{upstream={input,options};return new Response(new ReadableStream({start(controller){write=controller;}}),{headers});});
  const response=await POST(make()),reader=response.body.getReader();
  write.enqueue(new Uint8Array(new Float32Array([.25,-.5]).buffer));
  assert.deepEqual([...new Float32Array((await reader.read()).value.buffer)],[.25,-.5]);
  const recipe=JSON.parse(upstream.options.body);
  assert.equal(recipe.temperature,.7);assert.equal(recipe.seed,42);assert.equal(recipe.chunk_frames,10);
  write.close();assert.equal((await reader.read()).done,true);
});
test('proxy rejects changes to voice, speed, markup, and origin',async t=>{
  configure(t);
  for(const body of [{text:'Hello',voice:'Jack',speed:1},{text:'Hello',voice:'Madhan',speed:1.2},{text:'[pause] Hello',voice:'Madhan',speed:1}])assert.equal((await POST(make(body))).status,400);
  const request=make();request.headers.set('Origin','https://other.example');assert.equal((await POST(request)).status,403);
});
test('same-origin browser host survives a framework internal hostname',async t=>{
  configure(t);
  t.mock.method(globalThis,'fetch',async()=>new Response(new Float32Array([.25]),{headers}));
  const request=new Request('http://localhost:3005/api/clone',{method:'POST',headers:{Host:'127.0.0.1:3005',Origin:'http://127.0.0.1:3005','Content-Type':'application/json'},body:JSON.stringify({text:'Hello.',voice:'Madhan',speed:1})});
  assert.equal((await POST(request)).status,200);
});
test('proxy rejects int16 and preserves upstream failure and cancellation',async t=>{
  configure(t);
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response('wrong',{headers:{...headers,'X-Sample-Format':'s16le'}}));
  assert.equal((await POST(make())).status,502);
  let cancelled=false;
  mock.mock.mockImplementation(async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers}));
  const response=await POST(make());await response.body.cancel();assert.equal(cancelled,true);
  mock.mock.mockImplementation(async()=>new Response(new ReadableStream({start(controller){controller.error(new Error('cutoff'));}}),{headers}));
  const failed=await POST(make());await assert.rejects(failed.arrayBuffer(),/cutoff/);
});

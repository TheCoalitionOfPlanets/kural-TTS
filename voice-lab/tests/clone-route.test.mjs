import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {QWEN_VOICES,qwenModelUrl} from '../lib/qwen-source.mjs';

await build({entryPoints:['app/api/clone/route.ts'],outfile:'outputs/native/clone-route-test.mjs',bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent'});
const route=await import('../outputs/native/clone-route-test.mjs');
const {GET}=route;
const endpoint='https://kural-tts.vercel.app/api/clone';
function hosted(t,settings={}){
  for(const [name,value] of Object.entries({KURAL_QWEN_BROWSER_HOSTED:'1',...settings})){
    const previous=process.env[name];
    if(value===null)delete process.env[name];else process.env[name]=value;
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous;});
  }
}
test('hosted tuned voices are on by default, without an HF credential, each with its own Q7 bundle',async t=>{
  hosted(t,{KURAL_QWEN_BROWSER_HOSTED:null,HF_TOKEN:null});
  for(const key of ['madhan','kavi']){
    const response=await GET(new Request(endpoint+'?voice='+key));
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{mode:'browser',browserClone:true,modelBaseUrl:qwenModelUrl(QWEN_VOICES[key])});
  }
  assert.notEqual(qwenModelUrl(QWEN_VOICES.madhan),qwenModelUrl(QWEN_VOICES.kavi));
  for(const query of ['','?reference=1','?voice=voice-2','?voice=other','?voice=constructor'])assert.equal((await GET(new Request(endpoint+query))).status,404);
  assert.equal(route.POST,undefined);
  process.env.KURAL_QWEN_BROWSER_HOSTED='0';
  assert.equal((await GET(new Request(endpoint+'?voice=kavi'))).status,404);
});
test('hosted Kavi uses a private HTTPS source with no HF token',async t=>{
  const signedUrl='https://profiles.example/kavi.json?signature=private-signature';
  hosted(t,{HF_TOKEN:null,KURAL_QWEN_KAVI_PROFILE:signedUrl});
  const upstream=t.mock.method(globalThis,'fetch',async()=>new Response('corrupted'));
  const httpResponse=await GET(new Request(endpoint+'?voice=kavi&reference=1'));
  assert.equal(httpResponse.status,503);
  assert.doesNotMatch(await httpResponse.text(),/private-signature/);
  assert.equal(upstream.mock.callCount(),1);
  const [url,options]=upstream.mock.calls[0].arguments;
  assert.equal(url,signedUrl);
  assert.equal(options.headers,undefined);
  assert.equal(options.redirect,'error');
  assert.equal((await GET(new Request(endpoint+'?voice=kavi&reference=1',{headers:{'Sec-Fetch-Site':'cross-site'}}))).status,404);
  process.env.KURAL_QWEN_KAVI_PROFILE='http://profiles.example/kavi.json';
  assert.equal((await GET(new Request(endpoint+'?voice=kavi&reference=1'))).status,503);
  assert.equal(upstream.mock.callCount(),1);
});
test('hosted Kavi reads a private file source and checks its hash',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'kural-hosted-profile-'));
  t.after(()=>rm(folder,{recursive:true}));
  const file=join(folder,'kavi.json');
  await writeFile(file,Buffer.alloc(QWEN_VOICES.kavi.profile.bytes));
  hosted(t,{KURAL_QWEN_KAVI_PROFILE:file});
  const upstream=t.mock.method(globalThis,'fetch',async()=>new Response('unused'));
  assert.equal((await GET(new Request(endpoint+'?voice=kavi&reference=1'))).status,503);
  assert.equal(upstream.mock.callCount(),0);
});
test('hosted tuned voices use their pinned public profiles anonymously and enforce same-origin and integrity',async t=>{
  hosted(t,{HF_TOKEN:'obsolete-test-token'});
  const upstream=t.mock.method(globalThis,'fetch',async()=>new Response('corrupted'));
  for(const key of ['madhan','kavi']){
    const response=await GET(new Request(endpoint+`?voice=${key}&reference=1`));
    assert.equal(response.status,503);
    const [url,options]=upstream.mock.calls.at(-1).arguments;
    const {profile}=QWEN_VOICES[key];
    assert.equal(url,`https://huggingface.co/${profile.repo}/resolve/${profile.revision}/reference.json`);
    assert.equal(options.headers,undefined);
    assert.doesNotMatch(await response.text(),/obsolete-test-token/);
  }
  const calls=upstream.mock.callCount();
  for(const headers of [{Origin:'https://other.example'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'}]){
    assert.equal((await GET(new Request(endpoint+'?voice=kavi&reference=1',{headers}))).status,404);
  }
  assert.equal(upstream.mock.callCount(),calls);
});
test('the local Kavi profile is served only to a loopback, same-origin client',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'kural-browser-reference-'));
  t.after(()=>rm(folder,{recursive:true}));
  const file=join(folder,'kavi.json');
  const data={transcript:'Test profile',pcm:'fake'};
  await writeFile(file,JSON.stringify(data));
  hosted(t,{KURAL_QWEN_BROWSER_HOSTED:'0',KURAL_QWEN_BROWSER_REFERENCE_2:file});
  const local='http://127.0.0.1:3006/api/clone';
  assert.equal((await GET(new Request(local))).status,404);
  assert.deepEqual(await (await GET(new Request(local+'?voice=kavi'))).json(),{mode:'browser',browserClone:true});
  const profile=await GET(new Request(local+'?voice=kavi&reference=1'));
  assert.equal(profile.headers.get('cache-control'),'no-store');
  assert.equal(profile.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.deepEqual(await profile.json(),data);
  for(const headers of [{Origin:'https://example.com'},{'Sec-Fetch-Site':'same-site'},{Host:'example.com'}]){
    assert.equal((await GET(new Request(local+'?voice=kavi&reference=1',{headers}))).status,404);
  }
});

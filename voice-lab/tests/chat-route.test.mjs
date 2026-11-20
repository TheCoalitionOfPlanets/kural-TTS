import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

await build({entryPoints:['app/api/chat/route.ts'],outfile:'outputs/native/chat-test.mjs',bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent'});
const {POST}=await import('../outputs/native/chat-test.mjs');
const encoder=new TextEncoder();
const make=body=>new Request('https://kural.example/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)});
const events=async response=>(await response.text()).trim().split('\n').map(JSON.parse);

function configure(t){
  const previous=process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY='test-only-key';
  t.after(()=>{if(previous===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=previous;});
}

test('chat rejects invalid and oversized input before contacting the provider',async t=>{
  configure(t);
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('Unexpected provider call');});
  for(const input of [null,[],{},42,{prompt:''},{prompt:'x'.repeat(1501)}])assert.equal((await POST(make(input))).status,400);
  const invalid=await POST(make('{"prompt":"private text"'));
  assert.equal(invalid.status,400);assert.deepEqual(await invalid.json(),{error:'Invalid JSON.'});
  assert.equal((await POST(make({prompt:'x'.repeat(9000)}))).status,413);
  const crossSite=make({prompt:'Hello'});crossSite.headers.set('Origin','https://other.example');
  assert.equal((await POST(crossSite)).status,403);
  assert.equal(fetch.mock.callCount(),0);
});

test('chat accepts the local browser origin when Next uses an internal hostname', async t => {
  configure(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('data: [DONE]\n\n'));
  const request = new Request('http://localhost:3006/api/chat', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Host: '127.0.0.1:3006', Origin: 'http://127.0.0.1:3006'},
    body: JSON.stringify({prompt: 'Hello'}),
  });
  const response = await POST(request);
  assert.equal(response.status, 200);
  assert.deepEqual(await events(response), [{done: true}]);
  assert.equal(fetch.mock.callCount(), 1);
});

test('chat preserves split UTF-8 and SSE frames and signals completion',async t=>{
  configure(t);
  const bytes=encoder.encode(': keepalive\n\ndata: {"choices":[{"delta":{"content":"**Café** "}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"is open."}}]}\n\ndata: [DONE]\n\n');
  let offset=0;
  t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream({
    pull(controller){if(offset<bytes.length)controller.enqueue(bytes.slice(offset,++offset));else controller.close();},
  })));
  const result=await events(await POST(make({prompt:'Hello'})));
  assert.deepEqual(result,[{delta:'Café '},{delta:'is open.'},{done:true}]);
});

test('provider disconnects and failed finishes remain errors after partial output',async t=>{
  configure(t);
  for(const tail of ['', 'data: {"choices":[{"finish_reason":"length"}]}\n\n', 'data: {"error":{"message":"private provider detail"}}\n\n']){
    const mocked=t.mock.method(globalThis,'fetch',async()=>new Response('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'+tail));
    const result=await events(await POST(make({prompt:'Hello'})));
    assert.equal(result[0].delta,'Hello ');
    assert.match(result.at(-1).error,/stopped early/);
    assert.ok(!result.some(event=>event.done));
    assert.ok(!JSON.stringify(result).includes('private provider detail'));
    mocked.mock.restore();
  }
});

test('cancelling the chat response aborts the provider request',async t=>{
  configure(t);
  let signal,cancelled=false;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    signal=options.signal;
    return new Response(new ReadableStream({cancel(){cancelled=true;}}));
  });
  const response=await POST(make({prompt:'Hello'}));
  await response.body.cancel();
  assert.ok(signal.aborted);assert.ok(cancelled);
});

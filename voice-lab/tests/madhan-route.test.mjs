import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

await build({entryPoints:['app/api/madhan/route.ts'],outfile:'outputs/native/madhan-route-test.mjs',bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent'});
const {GET,POST}=await import('../outputs/native/madhan-route-test.mjs');
const make=body=>new Request('https://kural.example/api/madhan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

function configure(t,value='http://127.0.0.1:7862/'){
  const previous=process.env.KURAL_MADHAN_URL;
  if(value===null)delete process.env.KURAL_MADHAN_URL;else process.env.KURAL_MADHAN_URL=value;
  t.after(()=>{if(previous===undefined)delete process.env.KURAL_MADHAN_URL;else process.env.KURAL_MADHAN_URL=previous;});
}

function floatWav(samples){
  const data=new Float32Array(samples),bytes=new Uint8Array(44+data.byteLength),view=new DataView(bytes.buffer);
  const text=(offset,value)=>[...value].forEach((c,i)=>bytes[offset+i]=c.charCodeAt(0));
  text(0,'RIFF');view.setUint32(4,36+data.byteLength,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);
  view.setUint16(20,3,true);view.setUint16(22,1,true);view.setUint32(24,24000,true);view.setUint32(28,96000,true);view.setUint16(32,4,true);view.setUint16(34,32,true);
  text(36,'data');view.setUint32(40,data.byteLength,true);bytes.set(new Uint8Array(data.buffer),44);
  return bytes;
}

const ID='0123456789abcdef0123456789abcdef';
const studio=(overrides={})=>t=>t.mock.method(globalThis,'fetch',async(input,init)=>{
  const url=new URL(input),method=init?.method??'GET';
  const route=overrides[method+' '+url.pathname];if(route)return route(init);
  if(url.pathname==='/api/status')return Response.json({state:'ready',device:'NVIDIA GeForce RTX 4080',models:[{name:'madhan-6'}]});
  if(method==='POST'&&url.pathname==='/api/generate')return Response.json({id:ID,status:'queued'},{status:202});
  if(url.pathname==='/api/jobs/'+ID)return Response.json({id:ID,status:'done',audio_url:'/api/audio/'+ID});
  if(url.pathname==='/api/audio/'+ID)return new Response(floatWav([.25,-.5,.125]),{headers:{'Content-Type':'audio/wav'}});
  throw new Error('Unexpected studio call '+method+' '+url.pathname);
});

test('Madhan stays in the browser unless a GPU studio is configured',async t=>{
  configure(t,null);
  assert.deepEqual(await (await GET(new Request('https://kural.example/api/madhan'))).json(),{mode:'browser'});
});

test('a ready studio with madhan-6 reports native 24 kHz speech',async t=>{
  configure(t);studio()(t);
  const body=await (await GET(new Request('https://kural.example/api/madhan'))).json();
  assert.equal(body.mode,'native');assert.equal(body.ready,true);
  assert.equal(body.info.sampleRate,24000);assert.equal(body.info.warmed,true);assert.match(body.info.provider,/RTX 4080/);
});

test('generation returns the studio take as unmodified float PCM',async t=>{
  configure(t);const fetch=studio()(t);
  const response=await POST(make({text:'Hello there.',voice:'Madhan',speed:1}));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('x-speech-format'),'f32');assert.equal(response.headers.get('x-speech-samples'),'3');assert.equal(response.headers.get('x-speech-sample-rate'),'24000');
  assert.deepEqual([...new Float32Array(await response.arrayBuffer())],[.25,-.5,.125]);
  const generate=fetch.mock.calls.find(call=>String(call.arguments[0]).endsWith('/api/generate'));
  assert.deepEqual(JSON.parse(generate.arguments[1].body),{text:'Hello there.',model:'madhan-6'});
});

test('invalid input, cross-site calls and failed takes are rejected',async t=>{
  configure(t);studio({['GET /api/jobs/'+ID]:()=>Response.json({id:ID,status:'error',message:'This take did not pass the audio check.'})})(t);
  for(const input of [{},{text:''},{text:'x'.repeat(401)}])assert.equal((await POST(make(input))).status,400);
  const crossSite=make({text:'Hello.'});crossSite.headers.set('Origin','https://other.example');
  assert.equal((await POST(crossSite)).status,403);
  const failed=await POST(make({text:'Hello.'}));
  assert.equal(failed.status,502);assert.match((await failed.json()).error,/audio check/);
});

test('remote studios must use HTTPS',async t=>{
  configure(t,'http://cdc.example:7862/');studio()(t);
  assert.equal((await GET(new Request('https://kural.example/api/madhan'))).status,503);
});

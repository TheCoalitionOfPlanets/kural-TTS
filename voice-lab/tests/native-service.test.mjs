import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {SynthesisQueue} from '../native/scheduler.mjs';
import {createSpeechServer,encodeAudio} from '../native/http.mjs';
import {validateRequest} from '../native/engine.mjs';
import {decodePcm} from '../outputs/native/pipeline.mjs';

const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const input={text:'Hello there.',voice:'Bella',speed:1};
test('the speech API validates and preserves live continuation boundaries',()=>{
  assert.equal(validateRequest({...input,text:'The morning light',continuation:true}).plan.phrases[0].boundary,'continuation');
  assert.equal(validateRequest({...input,text:'The morning light'}).plan.phrases[0].boundary,'end');
  for(const continuation of ['true',1,null,{}])assert.throws(()=>validateRequest({...input,continuation}),{status:400});
});
const pcm=Float32Array.of(-.5,0,.25,.8);
const fakeEngine=()=>({healthy:true,info:{provider:'Native CPU',sampleRate:24000,warmed:true},calls:0,async synthesize(){this.calls++;return {pcm,phrases:1,timings:{phonemizeMs:0,tensorMs:0,inferenceMs:1,ipcMs:0,shapeMs:0,assemblyMs:0}};}});
async function service(t,options){const engine=fakeEngine();const {server,metrics}=createSpeechServer(engine,validateRequest,options);server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});return {engine,metrics,url:'http://127.0.0.1:'+server.address().port};}

test('cancellation holds the active CPU slot until inference returns, and drops pending work',async()=>{
  const queue=new SynthesisQueue(),gate=deferred(),active=new AbortController();let secondStarted=false;
  const first=queue.submit(()=>gate.promise,active.signal);const cancelled=assert.rejects(first,{status:499});active.abort();
  const pending=new AbortController();const dropped=queue.submit(()=>assert.fail('Cancelled queued work ran'),pending.signal);const dropCheck=assert.rejects(dropped,{status:499});pending.abort();
  const second=queue.submit(async()=>{secondStarted=true;return 2;});
  await cancelled;await dropCheck;assert.equal(secondStarted,false);assert.equal(queue.state.active,1);
  gate.resolve(1);assert.equal(await second,2);assert.equal(queue.state.active,0);
});
test('overload and queue deadlines reject explicitly without overlapping inference',async()=>{
  const queue=new SynthesisQueue({maxPending:1,maxQueueMs:20}),gate=deferred();
  const first=queue.submit(()=>gate.promise),second=queue.submit(()=>assert.fail('Expired work ran'));
  const expired=assert.rejects(second,{status:503});await assert.rejects(queue.submit(()=>0),{status:503});await expired;
  gate.resolve(1);await first;assert.equal(await queue.submit(async()=>3),3);
});
test('float audio is lossless and PCM16 is bounded, finite and correctly decoded',()=>{
  const float=encodeAudio(pcm,'f32');const array=float.buffer.slice(float.byteOffset,float.byteOffset+float.byteLength);
  assert.deepEqual(decodePcm(array,'f32',pcm.length,24000),pcm);
  const integer=encodeAudio(pcm,'pcm16');const decoded=decodePcm(integer.buffer.slice(integer.byteOffset,integer.byteOffset+integer.byteLength),'pcm16',pcm.length,24000);
  for(let i=0;i<pcm.length;i++)assert.ok(Math.abs(decoded[i]-pcm[i])<=1/32767);
  assert.throws(()=>decodePcm(array,'f32',999,24000));assert.throws(()=>decodePcm(array,'f32',pcm.length,48000));
  const invalid=Float32Array.of(NaN);assert.throws(()=>decodePcm(invalid.buffer,'f32',1,24000));
});
test('native HTTP validates requests before inference and exposes binary timing metadata',async t=>{
  const {engine,url}=await service(t);
  for(const value of [{...input,voice:'__proto__'},{...input,voice:'toString'},{...input,speed:null},{...input,text:'x'.repeat(1501)},{...input,format:'mp3'}]){
    const r=await fetch(url+'/v1/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});assert.equal(r.status,400);await r.arrayBuffer();
  }
  assert.equal(engine.calls,0);
  const response=await fetch(url+'/v1/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,format:'f32'})});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.match(response.headers.get('server-timing'),/queue;dur=/);
  assert.equal(response.headers.get('x-speech-samples'),'4');assert.deepEqual(Buffer.from(await response.arrayBuffer()),encodeAudio(pcm,'f32'));assert.equal(engine.calls,1);
});
test('backend authentication and readiness fail closed',async t=>{
  const token='test-token-with-at-least-32-characters',{engine,url}=await service(t,{token});
  const unauthorized=await fetch(url+'/health');assert.equal(unauthorized.status,401);await unauthorized.arrayBuffer();
  const headers={Authorization:'Bearer '+token};assert.equal((await fetch(url+'/health',{headers})).status,200);
  engine.healthy=false;
  const response=await fetch(url+'/v1/speech',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(input)});assert.equal(response.status,503);await response.arrayBuffer();assert.equal(engine.calls,0);
});
test('oversized chunked requests receive 413 without allocating an unbounded body',async t=>{
  const {engine,url}=await service(t);
  const status=await new Promise((resolve,reject)=>{
    const req=request(url+'/v1/speech',{method:'POST',headers:{'Content-Type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    req.on('error',reject);req.write('x'.repeat(17000));req.end();
  });
  assert.equal(status,413);assert.equal(engine.calls,0);
});

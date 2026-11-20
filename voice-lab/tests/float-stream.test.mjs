import test from 'node:test';
import assert from 'node:assert/strict';
import {readFloatStream} from '../lib/float-stream.ts';

const headers={'X-Speech-Format':'f32','X-Speech-Sample-Rate':'24000'};
test('streams exact floats before completion and accepts split samples and quiet chunks',async()=>{
  let write;
  const stream=new ReadableStream({start(controller){write=controller;}}),chunks=[];
  const finished=readFloatStream(new Response(stream,{headers}),pcm=>chunks.push(pcm));
  const bytes=new Uint8Array(new Float32Array([0,.25,-.5,.125]).buffer);
  write.enqueue(bytes.slice(0,5));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([...chunks[0]],[0]);
  write.enqueue(bytes.slice(5,11));write.enqueue(bytes.slice(11));write.close();
  assert.deepEqual([...(await finished)],[0,.25,-.5,.125]);
  assert.deepEqual(chunks.flatMap(pcm=>[...pcm]),[0,.25,-.5,.125]);
});
test('rejects truncated, silent, nonfinite, clipped, and failed streams',async()=>{
  for(const bytes of [new Uint8Array(3),new Uint8Array(new Float32Array([0]).buffer),new Uint8Array(new Float32Array([NaN]).buffer),new Uint8Array(new Float32Array([1]).buffer)]){
    await assert.rejects(readFloatStream(new Response(bytes,{headers}),()=>{}));
  }
  const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(new Float32Array([.25]).buffer));controller.error(new Error('cutoff'));}});
  await assert.rejects(readFloatStream(new Response(body,{headers}),()=>{}),/cutoff/);
});
test('cancels an upstream reader after invalid audio',async()=>{
  let cancelled=false;
  const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(new Float32Array([Infinity]).buffer));},cancel(){cancelled=true;}});
  await assert.rejects(readFloatStream(new Response(body,{headers}),()=>{}));
  assert.equal(cancelled,true);
});

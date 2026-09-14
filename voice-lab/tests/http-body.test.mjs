import test from 'node:test';
import assert from 'node:assert/strict';
import {BodyTooLargeError,readLimitedBody} from '../lib/http-body.ts';

test('body limit applies to streamed bytes even when content-length is missing or false',async()=>{
  for(const headers of [{},{'Content-Length':'1'}]){
    let cancelled=false;
    const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(4));controller.enqueue(new Uint8Array(5));},cancel(){cancelled=true;}});
    await assert.rejects(readLimitedBody(new Response(body,{headers}),8),BodyTooLargeError);
    assert.ok(cancelled);assert.equal(body.locked,false);
  }
});

test('body reader accepts the exact limit and empty bodies',async()=>{
  assert.equal((await readLimitedBody(new Response('12345678'),8)).byteLength,8);
  assert.equal((await readLimitedBody(new Response(null),8)).byteLength,0);
});

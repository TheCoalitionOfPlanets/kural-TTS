import test from 'node:test';
import assert from 'node:assert/strict';
import { qwenThreads, selectWasmThreads } from '../lib/runtime.ts';

test('unisolated and unsupported browsers retain a one-thread CPU fallback', () => {
  assert.equal(selectWasmThreads({isolated:false,sharedMemory:true,hardwareConcurrency:12}),1);
  assert.equal(selectWasmThreads({isolated:true,sharedMemory:false,hardwareConcurrency:12}),1);
});
test('thread selection respects available cores and explicit benchmark configurations', () => {
  assert.equal(selectWasmThreads({isolated:true,sharedMemory:true,hardwareConcurrency:12}),1);
  assert.equal(selectWasmThreads({isolated:true,sharedMemory:true,hardwareConcurrency:2,requested:4}),2);
  assert.equal(selectWasmThreads({isolated:true,sharedMemory:true,hardwareConcurrency:12,requested:1}),1);
  assert.throws(()=>selectWasmThreads({isolated:true,sharedMemory:true,hardwareConcurrency:12,requested:0}));
});

test('Qwen threads use more of a small CPU but always leave a core free',()=>{
  assert.deepEqual([1,2,3,4,6,8,12,32].map(qwenThreads),[1,1,2,3,4,6,8,8]);
  assert.equal(qwenThreads(Number.NaN),1);
});

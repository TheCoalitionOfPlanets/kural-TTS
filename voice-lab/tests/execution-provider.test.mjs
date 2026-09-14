import test from 'node:test';
import assert from 'node:assert/strict';
import { describeProviderFailure, normalizeProviderChoice, planExecutionProvider, WEBGL_MISSING_OPS } from '../lib/execution-provider.ts';

const all={webgpu:true,webgl:true};
const none={webgpu:false,webgl:false};

test('unknown stored values fall back to the automatic runtime', () => {
  assert.equal(normalizeProviderChoice('webgpu'),'webgpu');
  assert.equal(normalizeProviderChoice(null),'auto');
  assert.equal(normalizeProviderChoice('cuda'),'auto');
  assert.equal(normalizeProviderChoice(7),'auto');
});

test('automatic and explicit CPU selections start on WebAssembly without a note', () => {
  for(const choice of ['auto','wasm']){
    const plan=planExecutionProvider(choice,all);
    assert.deepEqual(plan,{provider:'wasm',requested:choice});
  }
});

test('a supported GPU provider is attempted as requested', () => {
  assert.deepEqual(planExecutionProvider('webgpu',all),{provider:'webgpu',requested:'webgpu'});
  assert.deepEqual(planExecutionProvider('webgl',all),{provider:'webgl',requested:'webgl'});
});

test('missing GPU hardware resolves to WebAssembly and explains why', () => {
  const gpu=planExecutionProvider('webgpu',none);
  assert.equal(gpu.provider,'wasm');
  assert.equal(gpu.requested,'webgpu');
  assert.match(gpu.note,/WebGPU adapter/);
  const gl=planExecutionProvider('webgl',none);
  assert.equal(gl.provider,'wasm');
  assert.match(gl.note,/WebGL2/);
});

test('a WebGL failure names the operators the provider cannot run', () => {
  const message=describeProviderFailure('webgl',new Error('no available backend found'));
  assert.match(message,/LSTM/);
  assert.match(message,/int64/);
  assert.match(message,/no available backend found/);
  for(const op of WEBGL_MISSING_OPS)assert.ok(message.includes(op),`missing ${op}`);
});

test('a WebGPU failure reports the runtime error without the WebGL operator list', () => {
  const message=describeProviderFailure('webgpu',new Error('device lost'));
  assert.match(message,/WebGPU/);
  assert.match(message,/device lost/);
  assert.ok(!message.includes('LSTM'));
});

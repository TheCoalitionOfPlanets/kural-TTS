import test from 'node:test';
import assert from 'node:assert/strict';
import { shapePhrase } from '../lib/prosody.ts';

function clip(){
  const pcm=new Float32Array(24000);
  for(let i=2400;i<18000;i++)pcm[i]=Math.sin((i-2400)*.12)*.1;
  // Quiet final consonants must survive silence detection.
  pcm.fill(.0005,18000,19000);
  return pcm;
}
test('pause shaping preserves speech and quiet endings without touching the original',()=>{
  const original=clip(),saved=original.slice();
  const output=shapePhrase(original,'sentence');
  assert.deepEqual(original,saved);
  const offset=1680; // 100 ms leading silence minus the 30 ms onset guard.
  assert.deepEqual(output.slice(2400-offset,19000-offset),original.slice(2400,19000));
  assert.equal(output[0],0);assert.equal(output.at(-1),0);
  assert.ok(output.every(Number.isFinite));
});
test('paragraphs pause longer than sentences, and sentences longer than clauses',()=>{
  const pcm=clip();
  assert.ok(shapePhrase(pcm,'paragraph').length>shapePhrase(pcm,'sentence').length);
  assert.ok(shapePhrase(pcm,'sentence').length>shapePhrase(pcm,'clause').length);
  assert.ok(shapePhrase(pcm,'sentence',.8).length>shapePhrase(pcm,'sentence',1.2).length);
  assert.equal(shapePhrase(pcm,'paragraph',1,true).length,shapePhrase(pcm,'clause',1,true).length);
});
test('audio shaping rejects invalid buffers and handles very short buffers',()=>{
  for(const input of [new Float32Array(),Float32Array.of(NaN),Float32Array.of(Infinity)])assert.throws(()=>shapePhrase(input,'end'));
  for(const input of [Float32Array.of(.1),Float32Array.of(.1,.2)])assert.ok(shapePhrase(input,'end').every(Number.isFinite));
});

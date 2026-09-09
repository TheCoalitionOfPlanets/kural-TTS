import test from 'node:test';
import assert from 'node:assert/strict';
import {LIVE_PARAGRAPH,LiveTextQueue} from '../lib/live-stream.ts';

test('streaming never submits unseen words and retains every sentence under slow inference',()=>{
  const queue=new LiveTextQueue(LIVE_PARAGRAPH),submitted=[];
  for(let i=0;i<3;i++)queue.appendWord();
  assert.equal(queue.text,'A new day');assert.equal(queue.takePhrase(),null);
  queue.appendWord();submitted.push(queue.takePhrase());
  assert.equal(submitted[0],'A new day begins.');
  // The producer can finish while the first request is still running.
  while(queue.appendWord())assert.equal(queue.takePhrase(),null);
  assert.equal(queue.typingDone,true);assert.equal(queue.done,false);
  queue.completePhrase();
  while(!queue.done){submitted.push(queue.takePhrase());queue.completePhrase();}
  assert.equal(submitted.join(' '),LIVE_PARAGRAPH);assert.equal(submitted.length,6);
  assert.equal(queue.takePhrase(),null);assert.equal(queue.appendWord(),false);
});

test('fast inference waits for the next complete sentence and flushes a final fragment once',()=>{
  const queue=new LiveTextQueue('Hello there! This is the final fragment'),spoken=[];
  while(queue.appendWord()){
    const phrase=queue.takePhrase();
    if(phrase){assert.ok(queue.text.endsWith(phrase));spoken.push(phrase);queue.completePhrase();}
  }
  assert.deepEqual(spoken,['Hello there!','This is the final fragment']);assert.equal(queue.done,true);
});

test('cancellation discards unsent sentences and prevents a stale completion from restarting typing',()=>{
  const queue=new LiveTextQueue('First sentence. Second sentence. Last words');
  queue.appendWord();queue.appendWord();assert.equal(queue.takePhrase(),'First sentence.');
  while(queue.appendWord()){}
  const text=queue.text;queue.cancel();queue.completePhrase();
  assert.equal(queue.takePhrase(),null);assert.equal(queue.appendWord(),false);
  assert.equal(queue.text,text);assert.equal(queue.done,false);
  assert.throws(()=>new LiveTextQueue(' '));assert.throws(()=>new LiveTextQueue('x'.repeat(1501)));
});

test('the typing producer can pause at a sentence boundary and resume as speech catches up',()=>{
  const queue=new LiveTextQueue(LIVE_PARAGRAPH);
  while(!queue.backlogged){queue.appendWord();queue.takePhrase();}
  assert.equal(queue.typingDone,false);assert.ok(queue.text.endsWith('quiet path.'));
  queue.completePhrase();queue.takePhrase();assert.equal(queue.backlogged,false);
  assert.equal(queue.appendWord(),true);assert.ok(queue.text.endsWith('We'));
});

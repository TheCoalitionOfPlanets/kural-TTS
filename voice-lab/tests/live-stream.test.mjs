import test from 'node:test';
import assert from 'node:assert/strict';
import {LIVE_PARAGRAPH,LIVE_PHRASE_WAIT,LiveTextQueue} from '../lib/live-stream.ts';

test('the first word is ready for synthesis at its arrival time',()=>{
  const queue=new LiveTextQueue('Hello from the live stream.');
  queue.appendWord(10);
  assert.equal(queue.text,'Hello');assert.equal(queue.takePhrase(10),'Hello');
  assert.equal(queue.hasMoreText,true);assert.equal(queue.takePhrase(10),null);
});

test('an unfinished phrase flushes at its deadline without waiting for punctuation',()=>{
  const queue=new LiveTextQueue('Hello from the live stream.');
  queue.appendWord(0);queue.takePhrase(0);queue.completePhrase();
  queue.appendWord(200);queue.appendWord(400);
  assert.equal(queue.takePhrase(200+LIVE_PHRASE_WAIT-1),null);
  assert.equal(queue.takePhrase(200+LIVE_PHRASE_WAIT),'from the');
  queue.completePhrase();queue.appendWord(600);queue.appendWord(800);
  assert.equal(queue.takePhrase(800),'live stream.');queue.completePhrase();
  assert.equal(queue.done,true);assert.equal(queue.hasMoreText,false);
});

test('queued audio permits more phrase context, while low headroom flushes promptly',()=>{
  const queue=new LiveTextQueue('Hello the morning light fills this quiet garden with warmth.');
  queue.appendWord(0);queue.takePhrase(0);queue.completePhrase();
  queue.appendWord(200);queue.appendWord(400);
  assert.equal(queue.takePhrase(500,2000),null);
  assert.equal(queue.takePhrase(500,300),'the morning');
  queue.completePhrase();
  for(let i=0;i<7;i++)queue.appendWord(600+i*200);
  assert.equal(queue.takePhrase(1800,2000),'light fills this quiet garden with warmth.');
  queue.completePhrase();assert.equal(queue.done,true);
});

test('slow inference keeps a bounded backlog and speaks every arrived word exactly once',()=>{
  const queue=new LiveTextQueue(LIVE_PARAGRAPH),spoken=[];
  let time=0;
  queue.appendWord(time);spoken.push(queue.takePhrase(time));
  while(!queue.backlogged){time+=200;assert.equal(queue.appendWord(time),true);assert.equal(queue.takePhrase(time),null);}
  const paused=queue.text;assert.equal(queue.appendWord(time),false);assert.equal(queue.text,paused);
  assert.equal(queue.typingDone,false);queue.completePhrase();
  for(let i=0;!queue.done&&i<1000;i++){
    time+=400;queue.appendWord(time);
    const phrase=queue.takePhrase(time);
    if(phrase){spoken.push(phrase);assert.ok(queue.text.startsWith(spoken.join(' ')));queue.completePhrase();}
  }
  assert.equal(queue.done,true);assert.equal(spoken.join(' '),LIVE_PARAGRAPH);
  assert.equal(queue.takePhrase(time),null);assert.equal(queue.appendWord(time),false);
  assert.ok(spoken.every(phrase=>phrase.split(' ').length<=12));
});

test('fast inference batches words, honors punctuation and flushes the final fragment',()=>{
  const queue=new LiveTextQueue('Hello there! This is the final fragment'),spoken=[];
  for(let now=0;queue.appendWord(now);now+=100){
    const phrase=queue.takePhrase(now);
    if(phrase){spoken.push(phrase);queue.completePhrase();}
  }
  assert.deepEqual(spoken,['Hello','there!','This is the final','fragment']);assert.equal(queue.done,true);
});

test('cancellation discards queued words and prevents a late completion from restarting',()=>{
  const queue=new LiveTextQueue('First sentence. Second sentence. Last words');
  queue.appendWord(0);assert.equal(queue.takePhrase(0),'First');
  while(queue.appendWord(1)){}
  const text=queue.text;queue.cancel();queue.completePhrase();
  assert.equal(queue.takePhrase(1000),null);assert.equal(queue.appendWord(1000),false);
  assert.equal(queue.text,text);assert.equal(queue.done,false);
  assert.throws(()=>new LiveTextQueue(' '));assert.throws(()=>new LiveTextQueue('x'.repeat(1501)));
});

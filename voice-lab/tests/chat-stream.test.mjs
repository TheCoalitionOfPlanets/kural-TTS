import test from 'node:test';
import assert from 'node:assert/strict';
import {AnswerSegmenter,cloneReserveSeconds,cloneTempo,combineClonePhrases,streamAnswer} from '../lib/chat-stream.ts';

test('clone batches preserve source text and offsets within the native request limit',()=>{
  const source='First sentence.\nNext sentence. '+ 'Last '.repeat(50);
  const phrases=[{start:0,end:15,text:source.slice(0,15)},{start:16,end:30,text:source.slice(16,30)},{start:31,end:source.length,text:source.slice(31)}];
  // The first request stays short; later requests merge.
  combineClonePhrases(phrases,0,source);
  assert.equal(phrases.length,3);
  // A slow engine (limit 0) keeps sentence-sized requests.
  combineClonePhrases(phrases,1,source,0);
  assert.equal(phrases.length,3);
  combineClonePhrases(phrases,1,source);
  assert.equal(phrases.length,2);assert.deepEqual(phrases[1],{start:16,end:source.length,text:source.slice(16)});
});

const drain=segmenter=>{const out=[];for(let phrase=segmenter.next();phrase;phrase=segmenter.next())out.push(phrase);return out;};

test('native clone starts with one short sentence, joining a lone greeting to the next',()=>{
  const segmenter = new AnswerSegmenter({nativeClone: true});
  const chunks = ['Hello there. ', 'It is a pleasure to meet you. ', 'How are you doing today? ', 'Is there anything I can help you with?'];
  segmenter.append(chunks[0]);
  assert.deepEqual(drain(segmenter),[]);
  segmenter.append(chunks[1]);
  assert.deepEqual(drain(segmenter).map(phrase=>phrase.text),['Hello there. It is a pleasure to meet you.']);
  segmenter.append(chunks[2]);segmenter.append(chunks[3]);
  assert.deepEqual(drain(segmenter),[]);
  segmenter.finish();
  assert.deepEqual(drain(segmenter).map(phrase=>phrase.text),[chunks[2]+chunks[3]]);
});

test('native clone splits a finished short answer at its first sentence',()=>{
  const segmenter = new AnswerSegmenter({nativeClone: true});
  segmenter.append('My appointment is tomorrow morning at ten thirty. Please remind me an hour before.');segmenter.finish();
  assert.deepEqual(drain(segmenter).map(phrase=>phrase.text),['My appointment is tomorrow morning at ten thirty.','Please remind me an hour before.']);
  const short = new AnswerSegmenter({nativeClone: true});
  short.append('Sure.');short.finish();
  assert.deepEqual(drain(short).map(phrase=>phrase.text),['Sure.']);
});

test('native clone still starts speaking a long reply before the text stream finishes',()=>{
  const segmenter = new AnswerSegmenter({nativeClone: true});
  const opening = 'The morning train leaves from the main platform. The station opens early, so you can arrive with time to spare. Bring a warm coat if you plan to wait outside.';
  segmenter.append(opening+' The next train');
  assert.deepEqual(drain(segmenter).map(phrase=>phrase.text),['The morning train leaves from the main platform.']);
  assert.equal(segmenter.drained,false);
});

test('speaks the opening clause as soon as its punctuation lands',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('Sure');
  assert.deepEqual(drain(segmenter),[]);
  segmenter.append(', the station ');
  assert.deepEqual(drain(segmenter).map(p=>p.text),['Sure,']);
  // Later phrases wait for a longer, more natural unit.
  segmenter.append('is quiet tonight and the coffee shop has closed. ');
  assert.deepEqual(drain(segmenter).map(p=>p.text),['the station is quiet tonight and the coffee shop has closed.']);
});

test('starts a punctuation-free opening without waiting for the whole answer',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('the quiet platform outside the station holds a single lamp above the empty benches');
  const first=drain(segmenter)[0];
  assert.ok(first,'expected an opening phrase');
  assert.ok(first.text.length<=70,first.text.length);
  assert.ok(!first.text.endsWith(' '));
});

test('cuts streamed text on sentence boundaries',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('The morning light fills the garden with warmth. ');
  segmenter.append('A gentle breeze moves through the trees and the birds sing above the path. ');
  assert.deepEqual(drain(segmenter).map(p=>p.text),[
    'The morning light fills the garden with warmth.',
    'A gentle breeze moves through the trees and the birds sing above the path.',
  ]);
});

test('phrase offsets cover the answer text without gaps',()=>{
  const segmenter=new AnswerSegmenter();
  const answer='Yes, of course. The train leaves at nine. Bring a warm coat with you.';
  for(const chunk of answer.match(/.{1,7}/gs))segmenter.append(chunk);
  segmenter.finish();
  const phrases=drain(segmenter);
  assert.equal(phrases[0].start,0);
  assert.equal(phrases.at(-1).end,answer.length);
  for(let i=1;i<phrases.length;i++)assert.equal(phrases[i].start,phrases[i-1].end);
  assert.equal(phrases.map(p=>p.text).join(' '),answer);
  assert.ok(segmenter.drained);
});

test('speaks the remainder once the answer is finished',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('It should work fine');
  assert.deepEqual(drain(segmenter),[]);
  segmenter.finish();
  assert.deepEqual(drain(segmenter).map(p=>p.text),['It should work fine']);
  assert.ok(segmenter.drained);
});

test('breaks a long unpunctuated run instead of stalling',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append(('word '.repeat(80)).trim());
  const phrases=drain(segmenter);
  assert.ok(phrases.length>=2);
  for(const phrase of phrases)assert.ok(phrase.text.length<=200,phrase.text.length);
});

test('a period inside initials does not end a phrase',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('The report from N.A.S.A. arrived this morning and it was long. ');
  assert.deepEqual(drain(segmenter).map(p=>p.text),['The report from N.A.S.A. arrived this morning and it was long.']);
});

test('skips fragments with nothing to pronounce',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('The answer is ready for you now. ');
  drain(segmenter);
  segmenter.append('...');segmenter.finish();
  assert.deepEqual(drain(segmenter),[]);
  assert.ok(segmenter.drained);
});

test('never emits a phrase the speech planner would reject',async()=>{
  const {planText}=await import('../lib/text.ts');
  const segmenter=new AnswerSegmenter();
  const answer='Good question! Groq streams the words, and the engine speaks each phrase as it lands. That keeps the wait short. Try it with any voice.';
  for(const character of answer)segmenter.append(character);
  segmenter.finish();
  for(const phrase of drain(segmenter))assert.ok(planText(phrase.text,'enhanced',true).phrases.length>0);
});

test('long unbroken words cannot stall a finished answer',()=>{
  const segmenter=new AnswerSegmenter();
  segmenter.append('a'.repeat(450));segmenter.finish();
  const phrases=drain(segmenter);
  assert.equal(phrases.map(phrase=>phrase.text).join(''),'a'.repeat(450));
  assert.ok(phrases.every(phrase=>phrase.text.length<=200));
  assert.ok(segmenter.drained);
});

test('answer client requires completion and reads a final frame without a newline',async t=>{
  const collect=async()=>{const out=[];for await(const value of streamAnswer('Hello',new AbortController().signal))out.push(value);return out;};
  const mocked=t.mock.method(globalThis,'fetch',async()=>new Response('{"delta":"Hello"}\n{"done":true}'));
  assert.deepEqual(await collect(),['Hello']);
  mocked.mock.mockImplementation(async()=>new Response('{"delta":"Hello"}\n'));
  await assert.rejects(collect(),/stopped early/);
  mocked.mock.mockImplementation(async()=>new Response('{"delta":"Hello"}\n{"error":"Upstream failed"}\n'));
  await assert.rejects(collect(),/Upstream failed/);
});

test('clone tempo eases the pace by at most 10% and only when the engine cannot keep up',()=>{
  assert.equal(cloneTempo({speed:1,natural:0,covered:false}),1);
  assert.equal(cloneTempo({speed:1,natural:1.2,covered:false}),1);
  assert.equal(cloneTempo({speed:1,natural:.88,covered:true}),1);
  assert.equal(cloneTempo({speed:1,natural:.95,covered:false}),.95);
  assert.equal(cloneTempo({speed:1,natural:.5,covered:false}),.9);
  assert.ok(Math.abs(cloneTempo({speed:1.3,natural:.88,covered:false})-1.17)<1e-9);
});

test('clone reserve keeps the base when the engine keeps ahead and covers the rest of the answer otherwise',()=>{
  assert.equal(cloneReserveSeconds({remainingSeconds:12,speed:1.4,waitSeconds:0},2.56),2.56);
  // 20 s left at 1.3x real time saves 4.6 s, which pays for one more 3 s prefill.
  assert.equal(cloneReserveSeconds({remainingSeconds:20,speed:1.3,waitSeconds:3},2.56),2.56);
  // Half real time: 12 s still to speak takes 24 s to make plus 2 s of prefill, so 14 s (plus margin) must be buffered.
  const reserve=cloneReserveSeconds({remainingSeconds:12,speed:.5,waitSeconds:2},2.56);
  assert.ok(Math.abs(reserve-(14*1.5+.3))<1e-9,String(reserve));
  // Play from that reserve: the prefill pause comes first (worst case), then half-speed generation. Never runs dry.
  for(let t=0;t<=26+reserve;t+=.01){
    const made=Math.min(12,Math.max(0,t-2)*.5);
    assert.ok(reserve+made>=Math.min(t,reserve+12)-1e-9,`ran dry at ${t}s`);
  }
});

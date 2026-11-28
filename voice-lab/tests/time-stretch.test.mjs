import test from 'node:test';
import assert from 'node:assert/strict';
import {TimeStretch} from '../lib/time-stretch.ts';

const rate=24000;
const tone=(seconds,hz=220)=>Float32Array.from({length:seconds*rate},(_,i)=>.5*Math.sin(2*Math.PI*hz*i/rate));
const crossingsPerSecond=pcm=>{
  const part=pcm.subarray(Math.floor(pcm.length*.2),Math.floor(pcm.length*.8));
  let count=0;for(let i=1;i<part.length;i++)if((part[i-1]<0)!==(part[i]<0))count++;
  return count*rate/part.length;
};
const run=(speed,input,size)=>{
  const stretch=new TimeStretch(speed),parts=[];
  for(let at=0;at<input.length;at+=size)parts.push(stretch.push(input.subarray(at,at+size)));
  parts.push(stretch.push(new Float32Array(0),true));
  const out=new Float32Array(parts.reduce((sum,part)=>sum+part.length,0));
  let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}
  return out;
};

test('stretch changes duration by the speed and keeps the pitch',()=>{
  const input=tone(3);
  for(const speed of [.5,.75,1.3,2]){
    const out=run(speed,input,9600);
    assert.ok(Math.abs(out.length-input.length/speed)<=1440,`${speed}: ${out.length} vs ${input.length/speed}`);
    const ratio=crossingsPerSecond(out)/crossingsPerSecond(input);
    assert.ok(Math.abs(ratio-1)<.02,`${speed}: pitch ratio ${ratio}`);
    assert.ok(out.every(sample=>Number.isFinite(sample)&&Math.abs(sample)<1),'invalid samples');
  }
});

test('streamed chunks give the same audio as one block, and normal speed rebuilds the input',()=>{
  const input=tone(2,180);
  assert.deepEqual(run(1.4,input,9600),run(1.4,input,input.length));
  // After the first frame's 20 ms fade-in, 1x output is the input itself.
  const same=run(1,input,9600);
  assert.ok(same.length>=input.length);
  for(let i=480;i<input.length;i++)assert.ok(Math.abs(same[i]-input[i])<1e-6,`sample ${i}`);
  assert.throws(()=>new TimeStretch(3));
  assert.throws(()=>new TimeStretch(1).setSpeed(.4));
});

test('a mid-stream speed change eases the pace without a click',()=>{
  const input=tone(3),stretch=new TimeStretch(1),parts=[];
  for(let at=0;at<input.length;at+=9600){
    if(at===28800)stretch.setSpeed(.85);
    parts.push(stretch.push(input.subarray(at,at+9600)));
  }
  parts.push(stretch.push(new Float32Array(0),true));
  const out=new Float32Array(parts.reduce((sum,part)=>sum+part.length,0));
  let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}
  // 1.2 s at 1x, then 1.8 s at 0.85x.
  assert.ok(Math.abs(out.length-(28800+43200/.85))<=1440,String(out.length));
  // A 220 Hz tone at 0.5 amplitude moves at most ~0.03 per sample; a seam would jump far more.
  let jump=0;for(let i=1000;i<out.length-1000;i++)jump=Math.max(jump,Math.abs(out[i]-out[i-1]));
  assert.ok(jump<.05,`largest step ${jump}`);
  assert.ok(Math.abs(crossingsPerSecond(out)/crossingsPerSecond(input)-1)<.02);
});

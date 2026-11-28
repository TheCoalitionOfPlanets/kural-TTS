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

test('streamed chunks give the same audio as one block, and normal speed passes through',()=>{
  const input=tone(2,180);
  assert.deepEqual(run(1.4,input,9600),run(1.4,input,input.length));
  assert.deepEqual(run(1,input,9600),input);
  assert.throws(()=>new TimeStretch(3));
});

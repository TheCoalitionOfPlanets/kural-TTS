import type { Trial } from './types';

export function median(values:number[]):number {
  if(!values.length)return 0;
  const sorted=[...values].sort((a,b)=>a-b);const middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}
export function summarize(trials:Trial[]) {
  return {firstMs:median(trials.map(t=>t.firstMs)),totalMs:median(trials.map(t=>t.totalMs)),duration:median(trials.map(t=>t.duration)),rtf:median(trials.map(t=>t.rtf))};
}
/** IEEE float WAV preserves the model's samples without integer clipping. */
export function wav(samples:Float32Array,sampleRate=24000):ArrayBuffer {
  const buffer=new ArrayBuffer(44+samples.length*4);const view=new DataView(buffer);
  const str=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  str(0,'RIFF');view.setUint32(4,buffer.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,3,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*4,true);view.setUint16(32,4,true);view.setUint16(34,32,true);str(36,'data');view.setUint32(40,samples.length*4,true);
  for(let i=0;i<samples.length;i++)view.setFloat32(44+i*4,samples[i],true);
  return buffer;
}

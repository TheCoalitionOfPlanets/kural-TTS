import type { Boundary } from './text';

const SAMPLE_RATE=24000;
/** Deliberate pauses in milliseconds. These are delivery heuristics, not learned emotions. */
const PAUSES:Record<Boundary,number>={continuation:70,clause:120,sentence:240,question:280,hesitation:360,paragraph:420,end:100};

/** Change only near-silent edges, preserving an 80 ms tail around the final sound. */
export function shapePhrase(raw:Float32Array,boundary:Boundary,speed=1,last=false):Float32Array {
  if(!raw.length||raw.some(value=>!Number.isFinite(value)))throw new Error('The model returned empty or invalid audio. Try a complete spoken sentence.');
  const window=120,threshold=.00035,maxScan=Math.min(Math.floor(raw.length/4),12000);
  function quiet(start:number,end:number):boolean {
    let energy=0;for(let i=start;i<end;i++)energy+=raw[i]*raw[i];
    return Math.sqrt(energy/(end-start))<threshold;
  }
  let leading=0,trailing=raw.length;
  while(leading+window<=maxScan&&quiet(leading,leading+window))leading+=window;
  while(raw.length-trailing+window<=maxScan&&quiet(trailing-window,trailing))trailing-=window;
  const start=Math.max(0,leading-720); // Keep 30 ms before the first detected sound.
  const guard=1920; // Keep 80 ms after the final detected sound.
  const pauseMs=last?100:PAUSES[boundary]/Math.max(.75,Math.min(speed,1.5));
  const tail=Math.max(guard,Math.round(pauseMs*SAMPLE_RATE/1000));
  const end=Math.min(raw.length,trailing+guard);
  const result=new Float32Array(Math.max(end,trailing+tail)-start);
  result.set(raw.subarray(start,end));
  // Five-millisecond ramps prevent a discontinuity at independently rendered joins.
  // The centre of the waveform and its pitch are unchanged.
  const fade=Math.min(120,Math.floor(result.length/2));
  for(let i=0;i<fade;i++){const gain=i/(fade-1);result[i]*=gain;result[result.length-1-i]*=gain;}
  return result;
}

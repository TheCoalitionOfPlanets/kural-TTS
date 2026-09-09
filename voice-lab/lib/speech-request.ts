import {aliases} from './model';
import {planText} from './text';

export const MAX_REQUEST_BYTES=16384;
export const MAX_AUDIO_BYTES=24000*240*4;
export type AudioFormat='f32'|'pcm16';
export function parseSpeechRequest(value:unknown){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Provide text, voice and speed.');
  const input=value as Record<string,unknown>;
  if(typeof input.text!=='string')throw new Error('Text must be a string.');
  if(typeof input.voice!=='string'||!Object.hasOwn(aliases,input.voice))throw new Error('Choose one of the eight available voices.');
  if(typeof input.speed!=='number'||!Number.isFinite(input.speed)||input.speed<.5||input.speed>2)throw new Error('Choose a speed between 0.5x and 2x.');
  if(input.format!==undefined&&input.format!=='f32'&&input.format!=='pcm16')throw new Error('Choose f32 or pcm16 audio.');
  if(input.continuation!==undefined&&typeof input.continuation!=='boolean')throw new Error('Continuation must be a boolean.');
  const continuation=input.continuation===true;
  const plan=planText(input.text,'enhanced',continuation);
  if(plan.phrases.length>32)throw new Error('Please use 32 speech phrases or fewer.');
  return {text:input.text,voice:input.voice,speed:input.speed,format:(input.format??'f32') as AudioFormat,continuation,plan};
}

export async function readLimitedBody(response:Response|Request,limit:number):Promise<ArrayBuffer>{
  if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw new Error('The response or request is too large.');}
  const reader=response.body?.getReader();if(!reader)return new ArrayBuffer(0);
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error('The response or request is too large.');}chunks.push(value);}
  }finally{reader.releaseLock();}
  const joined=new Uint8Array(size);let offset=0;for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.length;}return joined.buffer;
}

export function decodePcm(buffer:ArrayBuffer,format:string,samples:number,sampleRate:number):Float32Array{
  if(!['f32','pcm16'].includes(format)||sampleRate!==24000||!Number.isSafeInteger(samples)||samples<=0||samples>24000*240||buffer.byteLength!==samples*(format==='f32'?4:2))throw new Error('The speech service returned an invalid audio format.');
  const pcm=new Float32Array(samples),view=new DataView(buffer);let peak=0;
  for(let i=0;i<samples;i++){
    const value=format==='f32'?view.getFloat32(i*4,true):view.getInt16(i*2,true);
    pcm[i]=format==='f32'?value:value/(value<0?32768:32767);
    if(!Number.isFinite(pcm[i]))throw new Error('The speech service returned invalid audio.');
    peak=Math.max(peak,Math.abs(pcm[i]));
  }
  if(peak<.001)throw new Error('The speech service returned silent audio.');
  return pcm;
}

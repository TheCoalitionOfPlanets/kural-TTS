/** Decode bounded raw float PCM even when HTTP splits a sample across reads. */
export async function readFloatStream(response:Response,onChunk:(pcm:Float32Array)=>void):Promise<Float32Array>{
  if(response.headers.get('x-speech-format')!=='f32'||response.headers.get('x-speech-sample-rate')!=='24000'||!response.body)throw new Error('Invalid clone audio format.');
  const reader=response.body.getReader(),pieces:Float32Array[]=[];
  let tail=new Uint8Array(0),samples=0,peak=0,finished=false;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done){finished=true;break;}
      if(samples*4+tail.length+value.length>24000*31*4)throw new Error('Clone audio exceeded its limit.');
      const bytes=new Uint8Array(tail.length+value.length);bytes.set(tail);bytes.set(value,tail.length);
      const count=Math.floor(bytes.length/4),view=new DataView(bytes.buffer),pcm=new Float32Array(count);
      for(let i=0;i<count;i++){
        const sample=view.getFloat32(i*4,true);
        if(!Number.isFinite(sample)||Math.abs(sample)>=1)throw new Error('Clone returned invalid or clipped audio.');
        pcm[i]=sample;peak=Math.max(peak,Math.abs(sample));
      }
      tail=bytes.slice(count*4);
      if(count){samples+=count;pieces.push(pcm);onChunk(pcm.slice());}
    }
    if(tail.length||!samples||peak<.001)throw new Error('Clone returned incomplete or silent audio.');
    const pcm=new Float32Array(samples);let offset=0;
    for(const piece of pieces){pcm.set(piece,offset);offset+=piece.length;}
    return pcm;
  }finally{
    if(!finished)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

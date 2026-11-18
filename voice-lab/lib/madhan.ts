export type MadhanConditioning={audioFrames:number;mel:number[][];rmsScale:number;text:string;vocab:Record<string,number>};
export type MadhanAsset={bytes:number;sha256:string};
type MadhanAdapter={info:{vendor:string;architecture:string;isFallbackAdapter:boolean};features:ReadonlySet<string>;requestDevice:(options:{requiredFeatures:string[]})=>Promise<{lost:Promise<unknown>;destroy:()=>void}>};

export async function prepareMadhanGpu(gpu:{requestAdapter:()=>Promise<MadhanAdapter|null>}|undefined):Promise<MadhanAdapter>{
  const probeAdapter=await gpu?.requestAdapter();
  if(!probeAdapter||probeAdapter.info.isFallbackAdapter)throw new Error('Madhan needs hardware WebGPU. Try current Chrome or Edge with GPU acceleration, or choose Hugo or Jack.');
  if(!probeAdapter.features.has('shader-f16'))throw new Error('Madhan needs WebGPU float16 support. Choose Hugo or Jack on this device.');
  try{
    const probe=await probeAdapter.requestDevice({requiredFeatures:['shader-f16']});
    try{
      let lost=false;void probe.lost.then(()=>{lost=true;});
      await Promise.resolve();
      if(lost)throw new Error('GPU device is already lost.');
    }finally{probe.destroy();}
  }catch{throw new Error('Madhan could not start a GPU device. Check browser GPU acceleration, or choose Hugo or Jack.');}
  // requestDevice consumes its adapter. ORT must receive a fresh adapter for its own device.
  const adapter=await gpu!.requestAdapter();
  if(!adapter||adapter.info.isFallbackAdapter||!adapter.features.has('shader-f16'))throw new Error('Madhan could not reserve a compatible GPU device. Choose Hugo or Jack.');
  return adapter;
}

/** Match F5's English character preparation; Chinese/pinyin inference is not enabled here. */
export function madhanCharacters(text:string):string[]{
  const translated=text.normalize('NFC').replaceAll(';',',').replace(/[“”]/g,'"').replace(/[‘’]/g,"'");
  const chars:string[]=[];
  for(const segment of translated.match(/[A-Za-z0-9]+|[^A-Za-z0-9]/gu)??[]){
    if(chars.length&&segment.length>1&&!" :'\"".includes(chars.at(-1)!))chars.push(' ');
    chars.push(...segment);
  }
  return chars;
}

export function prepareMadhanInput(text:string,speed:number,conditioning:MadhanConditioning,maxFrames:number){
  if(!Number.isFinite(speed)||speed<.5||speed>2)throw new Error('Choose a speed between 0.5x and 2x.');
  if(!text.trim())throw new Error('Enter text for Madhan to speak.');
  const chars=madhanCharacters(conditioning.text+text);
  const encode=new TextEncoder(),referenceBytes=encode.encode(conditioning.text).length,bytes=encode.encode(text).length;
  if(referenceBytes<1||!Number.isSafeInteger(conditioning.audioFrames)||conditioning.audioFrames<1)throw new Error('Invalid Madhan conditioning.');
  const frames=Math.max(conditioning.mel.length+1,chars.length+1,conditioning.audioFrames+Math.floor(conditioning.audioFrames/referenceBytes*bytes/(speed*(bytes<10?.3:1))));
  if(!Number.isSafeInteger(frames)||frames>maxFrames)throw new RangeError('This phrase is too long for Madhan on this device. Use a shorter phrase or increase speed.');
  const tokens=new BigInt64Array(frames).fill(-1n);
  chars.forEach((char,i)=>{
    if(!Object.hasOwn(conditioning.vocab,char))throw new Error('Madhan cannot speak this character: '+char);
    tokens[i]=BigInt(conditioning.vocab[char]);
  });
  return {frames,tokens};
}

export function splitMadhanText(text:string,speed:number,conditioning:MadhanConditioning,maxFrames:number):string[]{
  const pieces:string[]=[];let current='';
  for(const word of text.trim().split(/\s+/)){
    const candidate=current?current+' '+word:word;
    try{prepareMadhanInput(candidate,speed,conditioning,maxFrames);current=candidate;}
    catch(error){
      if(!(error instanceof RangeError)||!current)throw error;
      pieces.push(current);prepareMadhanInput(word,speed,conditioning,maxFrames);current=word;
    }
  }
  if(current)pieces.push(current);
  return pieces;
}

export function swaySchedule():Float32Array{
  return Float32Array.from({length:33},(_,i)=>i===32?1:1-Math.cos(Math.PI/2*i/32));
}

export async function verifyMadhanAsset(bytes:ArrayBuffer,expected:MadhanAsset):Promise<void>{
  if(bytes.byteLength!==expected.bytes)throw new Error('Incomplete Madhan asset size. Please retry the download.');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(hash!==expected.sha256)throw new Error('Madhan asset integrity check failed. Please retry the download.');
}

/** Vocos center-mode ISTFT. Spectra use [real bins, imaginary bins] × frames layout. */
export function istft(spectrum:Float32Array,frames:number,nFft=1024,hop=256):Float32Array{
  const bins=nFft/2+1;
  if(!Number.isSafeInteger(frames)||frames<2||nFft<4||nFft>4096||(nFft&(nFft-1))!==0||!Number.isInteger(hop)||hop<1||hop>nFft||spectrum.length!==2*bins*frames)throw new Error('The decoder returned an invalid spectrum.');
  const size=nFft+hop*(frames-1),wave=new Float64Array(size),envelope=new Float64Array(size);
  const real=new Float64Array(nFft),imag=new Float64Array(nFft);
  const window=Float64Array.from({length:nFft},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/nFft));
  for(let frame=0;frame<frames;frame++){
    for(let k=0;k<bins;k++){
      const r=spectrum[k*frames+frame],im=spectrum[(bins+k)*frames+frame];
      if(!Number.isFinite(r)||!Number.isFinite(im))throw new Error('The decoder returned non-finite audio.');
      real[k]=r;imag[k]=k===0||k===bins-1?0:im;
      if(k>0&&k<bins-1){real[nFft-k]=r;imag[nFft-k]=-im;}
    }
    for(let i=1,j=0;i<nFft;i++){
      let bit=nFft>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
      if(i<j){[real[i],real[j]]=[real[j],real[i]];[imag[i],imag[j]]=[imag[j],imag[i]];}
    }
    for(let width=2;width<=nFft;width*=2){
      const angle=2*Math.PI/width,baseReal=Math.cos(angle),baseImag=Math.sin(angle);
      for(let start=0;start<nFft;start+=width){
        let wr=1,wi=0;
        for(let j=0;j<width/2;j++){
          const a=start+j,b=a+width/2,tr=wr*real[b]-wi*imag[b],ti=wr*imag[b]+wi*real[b];
          real[b]=real[a]-tr;imag[b]=imag[a]-ti;real[a]+=tr;imag[a]+=ti;
          const next=wr*baseReal-wi*baseImag;wi=wr*baseImag+wi*baseReal;wr=next;
        }
      }
    }
    for(let i=0;i<nFft;i++){
      wave[frame*hop+i]+=real[i]/nFft*window[i];
      envelope[frame*hop+i]+=window[i]*window[i];
    }
  }
  const pcm=new Float32Array(hop*(frames-1));
  for(let i=0;i<pcm.length;i++)pcm[i]=wave[i+nFft/2]/envelope[i+nFft/2];
  return pcm;
}

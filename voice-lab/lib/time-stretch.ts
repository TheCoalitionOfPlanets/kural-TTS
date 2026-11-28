/**
 * Streaming WSOLA time stretch: changes speaking speed without changing pitch.
 * The Qwen voices have no speed control, so their 24 kHz output is stretched as it streams.
 * Each 40 ms Hann frame is overlap-added at a fixed 20 ms output hop; its input position advances by
 * 20 ms × speed, nudged up to ±7 ms to the offset that best continues the previous frame's waveform.
 * The speed may change between frames (setSpeed), so a stalled engine can ease the pace mid-sentence.
 * At 1× each frame is the input's own continuation, so after a 20 ms fade-in the output is the input.
 */
const FRAME=960,HOP=FRAME/2,SEEK=160;
const WINDOW=Float32Array.from({length:FRAME},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/FRAME));

export class TimeStretch{
  private input=new Float32Array(0);
  private start=0; // absolute index of input[0]
  private cursor=0; // absolute input position the next frame aims for
  private previous=-1; // absolute input position of the last frame
  private tail=new Float32Array(HOP);
  private speed=1;
  constructor(speed:number){this.setSpeed(speed);}

  /** Changes the speed from the next frame on; the waveform stays continuous. */
  setSpeed(speed:number){
    if(!(speed>=.5&&speed<=2))throw new Error('Choose a speed between 0.5 and 2.');
    this.speed=speed;
  }

  /** Adds generated samples and returns the stretched samples now final. `last` flushes the remainder. */
  push(samples:Float32Array,last=false):Float32Array{
    const joined=new Float32Array(this.input.length+samples.length);
    joined.set(this.input);joined.set(samples,this.input.length);this.input=joined;
    const end=this.start+this.input.length,out:Float32Array[]=[];
    for(;;){
      const nominal=Math.round(this.cursor);
      if(last?nominal>=end:nominal+SEEK+FRAME>end)break;
      const position=this.previous<0?nominal:this.align(nominal,end);
      const frame=new Float32Array(FRAME);
      for(let i=0;i<FRAME;i++){const at=position+i-this.start;frame[i]=(at<this.input.length?this.input[at]:0)*WINDOW[i];}
      const ready=this.tail;
      for(let i=0;i<HOP;i++)ready[i]+=frame[i];
      out.push(ready);
      this.tail=frame.slice(HOP);
      this.previous=position;this.cursor+=HOP*this.speed;
      // Keep what the next frame's search and its continuation reference can still read.
      const keep=Math.min(Math.round(this.cursor)-SEEK,this.previous+HOP);
      if(keep>this.start){this.input=this.input.slice(keep-this.start);this.start=keep;}
    }
    if(last){out.push(this.tail);this.tail=new Float32Array(HOP);}
    const result=new Float32Array(out.reduce((sum,part)=>sum+part.length,0));
    let offset=0;for(const part of out){result.set(part,offset);offset+=part.length;}
    return result;
  }

  /** Picks the start within ±SEEK of `nominal` whose first half-frame best matches the previous frame's natural continuation. */
  private align(nominal:number,end:number):number{
    // At normal speed the natural continuation is the input itself, so the frames rebuild it exactly.
    if(this.speed===1&&Math.abs(nominal-this.previous-HOP)<=SEEK)return this.previous+HOP;
    const reference=this.previous+HOP-this.start;
    let best=nominal,score=-Infinity;
    for(let shift=-SEEK;shift<=SEEK;shift++){
      const candidate=nominal+shift-this.start;
      if(candidate<0||candidate+FRAME>end-this.start)continue;
      let sum=0;
      for(let i=0;i<HOP;i++)sum+=this.input[candidate+i]*this.input[reference+i];
      if(sum>score){score=sum;best=nominal+shift;}
    }
    return best;
  }
}

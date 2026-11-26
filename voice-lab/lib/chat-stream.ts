/** Turns a streamed answer into speakable phrases while the words are still arriving.
 * Cuts on real punctuation wherever possible so each phrase carries its own prosody,
 * and starts speaking after a short lead-in so the first audio is not held back. */
export type StreamedPhrase={text:string;start:number;end:number};

/** Combine available clone phrases to avoid another reference prefill at every short pause. */
export function combineClonePhrases(phrases:StreamedPhrase[],cursor:number,source:string){
  const first=phrases[cursor];if(!first)return;
  let count=1,end=first.end;
  while(cursor+count<phrases.length&&phrases[cursor+count].end-first.start<=320){
    end=phrases[cursor+count].end;count++;
  }
  if(count>1)phrases.splice(cursor,count,{start:first.start,end,text:source.slice(first.start,end)});
}

/**
 * Seconds of audio to hold before playback (re)starts mid-phrase, so a CPU slower than real time does not run dry.
 * Speaking the rest of the phrase takes `remaining` seconds, and generating it takes `remaining/speed`. Starting with
 * `buffered` seconds therefore covers the phrase only when buffered >= remaining*(1/speed-1). Speed is measured from
 * the phrase request, so the reference prefill counts against it. Fast engines keep the fixed base reserve.
 */
export function cloneReserveSeconds(phrase:{characters:number;audioSeconds:number;elapsedSeconds:number;secondsPerCharacter:number},base:number){
  const remaining=Math.max(0,phrase.characters*phrase.secondsPerCharacter-phrase.audioSeconds);
  const speed=phrase.audioSeconds/Math.max(.001,phrase.elapsedSeconds);
  if(speed>=1||remaining===0)return base;
  return Math.max(base,remaining*(1/speed-1)*1.2+.3);
}

const FIRST_MIN=3,PHRASE_MIN=55,CLAUSE_AT=130,HARD_MAX=200,FIRST_FORCE=70;
// A standalone greeting is shorter than the clone's startup reserve. Keep it with the next sentence.
const NATIVE_CLONE_MIN=120;
const SENTENCE=/[.!?…]+["')\]]*(?=\s)/g;
const CLAUSE=/[,;:—](?=\s)/g;
const SPOKEN=/[\p{L}\p{N}]/u;
// Initials and initialisms end in a period without ending the sentence.
const INITIAL=/(?:\b[A-Z]\.|(?:[A-Za-z]\.){2,})["')\]]*$/;

function boundary(pattern:RegExp,body:string,min:number,limit:number):number{
  for(const match of body.matchAll(pattern)){
    const end=match.index+match[0].length;
    if(end>limit)break;
    if(end<min)continue;
    if(match[0][0]==='.'&&INITIAL.test(body.slice(0,end)))continue;
    return end;
  }
  return -1;
}

export class AnswerSegmenter{
  text='';
  private consumed=0;
  private finished=false;
  private started=false;
  private readonly nativeClone:boolean;
  constructor({nativeClone=false}={}){this.nativeClone=nativeClone;}
  /** Every character has been handed out as a phrase. */
  get drained(){return this.finished&&this.consumed>=this.text.length;}
  append(chunk:string){this.text+=chunk;}
  finish(){this.finished=true;}
  /** The next phrase that can be spoken now, or null while more text is needed. */
  next():StreamedPhrase|null{
    while(true){
      const start=this.consumed,rest=this.text.slice(start);
      const lead=rest.length-rest.trimStart().length,body=rest.slice(lead);
      if(!body){if(this.finished)this.consumed=this.text.length;return null;}
      const min=this.nativeClone?NATIVE_CLONE_MIN:this.started?PHRASE_MIN:FIRST_MIN;
      let cut=-1;
      if(this.finished&&body.length<=HARD_MAX)cut=body.length;
      if(cut<0)cut=boundary(SENTENCE,body,min,HARD_MAX);
      if(cut<0&&(!this.started||body.length>=CLAUSE_AT))cut=boundary(CLAUSE,body,min,HARD_MAX);
      if(cut<0){
        const force=this.nativeClone||this.started?HARD_MAX:FIRST_FORCE;
        if(body.length>force){const space=body.lastIndexOf(' ',force);cut=space>=min?space:force;}
      }
      if(cut<0)return null;
      const text=body.slice(0,cut).trim(),end=start+lead+cut;
      this.consumed=end;
      // A fragment with nothing to pronounce is skipped, not sent to the engine.
      if(!SPOKEN.test(text))continue;
      this.started=true;
      return {text,start,end};
    }
  }
}

const MAX_ANSWER_BYTES=65536;
/** Streams one answer from the chat route as plain text deltas. */
export async function* streamAnswer(prompt:string,signal:AbortSignal):AsyncGenerator<string>{
  const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt}),cache:'no-store',signal});
  if(!response.ok||!response.body){
    let message='The assistant could not answer. Please retry.';
    try{const data=await response.json() as {error?:unknown};if(typeof data.error==='string')message=data.error;}catch{/* A non-JSON failure keeps the generic message. */}
    throw new Error(message);
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)buffer+=decoder.decode()+'\n';
      else {size+=value.length;buffer+=decoder.decode(value,{stream:true});}
      if(size>MAX_ANSWER_BYTES)throw new Error('The answer was too long to read aloud.');
      let index;
      while((index=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);
        if(!line)continue;
        const event=JSON.parse(line) as {delta?:unknown;error?:unknown;done?:unknown};
        if(typeof event.error==='string')throw new Error(event.error);
        if(typeof event.delta==='string'&&event.delta)yield event.delta;
        if(event.done===true)return;
      }
      if(done)throw new Error('The answer stopped early. Please retry.');
    }
  }finally{await reader.cancel().catch(()=>{/* The stream may already be closed. */});reader.releaseLock();}
}

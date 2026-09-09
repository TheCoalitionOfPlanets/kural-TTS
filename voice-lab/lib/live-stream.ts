export const LIVE_PARAGRAPH='Welcome! The morning light fills the garden with warmth. A gentle breeze moves through the trees, and birds sing above the quiet path. We take a moment to listen, then follow the path toward the river. Every small sound becomes part of the story. With each new sentence, the story continues to unfold, one word at a time.';
export const LIVE_WORD_INTERVAL=200;
export const LIVE_PHRASE_WAIT=300;
const MAX_PHRASE_WORDS=12;
const MAX_PENDING_WORDS=24;

/** Send the first word immediately, then batch arrived words while one request runs. */
export class LiveTextQueue {
  private words:string[];
  private cursor=0;
  private pending:{word:string;at:number}[]=[];
  private started=false;
  private running=false;
  private stopped=false;
  constructor(paragraph:string){
    if(!paragraph.trim()||paragraph.length>1500)throw new Error('Use a paragraph between 1 and 1,500 characters.');
    this.words=paragraph.trim().split(/\s+/);
  }
  get text(){return this.words.slice(0,this.cursor).join(' ');}
  get typingDone(){return this.cursor===this.words.length;}
  get inFlight(){return this.running;}
  get waiting(){return !this.running&&this.pending.length>0;}
  waitMs(now=performance.now(),audioAheadMs=0){
    const limit=Math.max(LIVE_PHRASE_WAIT,Math.min(1200,audioAheadMs-400));
    return Math.max(0,limit-(now-(this.pending[0]?.at??now)));
  }
  get backlogged(){return this.pending.length>=MAX_PENDING_WORDS;}
  get hasMoreText(){return !this.typingDone||this.pending.length>0;}
  get done(){return !this.stopped&&this.typingDone&&!this.running&&this.pending.length===0;}
  appendWord(now=performance.now()){
    if(this.stopped||this.typingDone||this.backlogged)return false;
    this.pending.push({word:this.words[this.cursor++],at:now});
    return true;
  }
  takePhrase(now=performance.now(),audioAheadMs=0):string|null{
    if(this.stopped||this.running||!this.pending.length)return null;
    // Preserve punctuation where possible; never wait for a complete sentence.
    const boundary=this.pending.slice(0,MAX_PHRASE_WORDS).findIndex(({word})=>/[,;:.!?]["')\]]*$/.test(word));
    const targetWords=audioAheadMs>=1600?8:4;
    if(this.started&&boundary<0&&!this.typingDone&&this.pending.length<targetWords&&this.waitMs(now,audioAheadMs)>0)return null;
    const count=!this.started?1:boundary>=0?boundary+1:Math.min(MAX_PHRASE_WORDS,this.pending.length);
    const phrase=this.pending.splice(0,count).map(({word})=>word).join(' ');
    this.started=true;this.running=true;return phrase;
  }
  completePhrase(){this.running=false;}
  cancel(){this.stopped=true;this.pending=[];this.running=false;}
}

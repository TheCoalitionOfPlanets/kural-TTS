export const LIVE_PARAGRAPH='A new day begins. The morning light fills the garden with warmth. A gentle breeze moves through the trees, and birds sing above the quiet path. We take a moment to listen, then follow the path toward the river. Every small sound becomes part of the story. With each new sentence, the story continues to unfold, one word at a time.';
export const LIVE_WORD_INTERVAL=200;

/** Only newly arrived words enter the speech queue. One sentence is in flight at a time. */
export class LiveTextQueue {
  private words:string[];
  private cursor=0;
  private sentence:string[]=[];
  private pending:string[]=[];
  private running=false;
  private stopped=false;
  constructor(paragraph:string){
    if(!paragraph.trim()||paragraph.length>1500)throw new Error('Use a paragraph between 1 and 1,500 characters.');
    this.words=paragraph.trim().split(/\s+/);
  }
  get text(){return this.words.slice(0,this.cursor).join(' ');}
  get typingDone(){return this.cursor===this.words.length;}
  get inFlight(){return this.running;}
  get backlogged(){return this.sentence.length===0&&this.pending.length+Number(this.running)>=3;}
  get done(){return !this.stopped&&this.typingDone&&!this.running&&this.pending.length===0;}
  appendWord(){
    if(this.stopped||this.typingDone)return false;
    const word=this.words[this.cursor++];this.sentence.push(word);
    // The built-in sample has ordinary sentence endings, without abbreviations.
    if(/[.!?]["')\]]*$/.test(word)||this.typingDone){
      this.pending.push(this.sentence.join(' '));this.sentence=[];
    }
    return true;
  }
  takePhrase():string|null{
    if(this.stopped||this.running)return null;
    const next=this.pending.shift();
    if(next===undefined)return null;
    this.running=true;return next;
  }
  completePhrase(){this.running=false;}
  cancel(){this.stopped=true;this.pending=[];this.sentence=[];this.running=false;}
}

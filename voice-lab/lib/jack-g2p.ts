/** English text -> phonemes for Jack (KittenTTS 2 nano), ported from the Python front end it was trained with:
 * misaki's US lexicon (gold, then silver) with its stress, -s/-ed/-ing and context rules, then CMUdict, then
 * espeak for words neither knows (training used espeak as misaki's fallback). spaCy's part-of-speech tags are
 * not available in the browser; the few rules that use them assume the common reading ("a" as an article). */
import {phonemize} from 'phonemizer';

type Entry=string|Record<string,string|null>;
export type JackLexiconData={gold:Record<string,Entry>;silver:Record<string,Entry>;cmu:Record<string,string>};
type Context={futureVowel:boolean|null;futureTo:boolean;tag?:Tag};
type Tag='VERB'|'NOUN'|'DT';
type Result=[string|null,number|null];

const DIPHTHONGS=new Set('AIOQWYʤʧ');
const VOWELS=new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const CONSONANTS=new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ');
const NON_QUOTE_PUNCTS=new Set(';:,.!?—…');
const PUNCTS=new Set(';:,.!?—…"“”');
const SUBTOKEN_JUNKS=new Set("',-._‘’/");
const US_TAUS=new Set('AIOWYiuæɑəɛɪɹʊʌ');
const PRIMARY='ˈ',SECONDARY='ˌ';
const SYMBOLS:Record<string,string>={'%':'percent','&':'and','+':'plus','@':'at'};
const DIGITS='zero one two three four five six seven eight nine'.split(' ');
/** Stand-ins for spaCy's tags on the words misaki pronounces by part of speech (record, present, live...). */
const BEFORE_VERB=new Set(['i','you','we','they','he','she','it','to','will','would','can','could','should','must','might','may','shall','do','does','did',"don't","doesn't","didn't","won't","can't","let's",'please','not','never','always','often','also','just']);
const BEFORE_NOUN=new Set(['a','an','the','my','your','his','her','its','our','their','this','these','those','some','any','each','every','no','of','for','with']);
function guessTag(word:string,previous:string|null):Tag|undefined{
  if(lower(word)==='that')return previous===null?'DT':undefined;
  if(previous===null)return undefined;
  if(BEFORE_VERB.has(previous))return 'VERB';
  if(BEFORE_NOUN.has(previous))return 'NOUN';
  return undefined;
}
const isAlpha=(s:string)=>/^\p{L}+$/u.test(s);
const isLexiconChars=(s:string)=>/^[A-Za-z'-]+$/.test(s);
const capitalize=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1).toLowerCase();
const upper=(s:string)=>s.toUpperCase(),lower=(s:string)=>s.toLowerCase();

export function applyStress(ps:string|null,stress:number|null):string|null{
  if(ps===null||stress===null)return ps;
  const restress=(p:string)=>{
    const chars=[...p];
    const keyed=chars.map((c,i)=>{
      if(c!==PRIMARY&&c!==SECONDARY)return {k:i,c};
      const j=chars.findIndex((v,x)=>x>=i&&VOWELS.has(v));
      return {k:j<0?i:j-.5,c};
    });
    return keyed.sort((a,b)=>a.k-b.k||(a.c<b.c?-1:a.c>b.c?1:0)).map(x=>x.c).join('');
  };
  const hasVowel=[...ps].some(c=>VOWELS.has(c));
  const noStress=!ps.includes(PRIMARY)&&!ps.includes(SECONDARY);
  if(stress< -1)return ps.replaceAll(PRIMARY,'').replaceAll(SECONDARY,'');
  if(stress===-1||((stress===0||stress===-.5)&&ps.includes(PRIMARY)))return ps.replaceAll(SECONDARY,'').replaceAll(PRIMARY,SECONDARY);
  if((stress===0||stress===.5||stress===1)&&noStress)return hasVowel?restress(SECONDARY+ps):ps;
  if(stress>=1&&!ps.includes(PRIMARY)&&ps.includes(SECONDARY))return ps.replaceAll(SECONDARY,PRIMARY);
  if(stress>1&&noStress)return hasVowel?restress(PRIMARY+ps):ps;
  return ps;
}
const stressWeight=(ps:string)=>[...ps].reduce((n,c)=>n+(DIPHTHONGS.has(c)?2:1),0);

function grow(d:Record<string,Entry>):Map<string,Entry>{
  const map=new Map<string,Entry>();
  for(const [k,v] of Object.entries(d)){
    if(k.length<2)continue;
    if(k===lower(k)){if(k!==capitalize(k))map.set(capitalize(k),v);}
    else if(k===capitalize(lower(k)))map.set(lower(k),v);
  }
  for(const [k,v] of Object.entries(d))map.set(k,v);
  return map;
}

class Lexicon{
  golds:Map<string,Entry>;silvers:Map<string,Entry>;
  constructor(data:JackLexiconData){this.golds=grow(data.gold);this.silvers=grow(data.silver);}
  private gold(word:string){const v=this.golds.get(word);return typeof v==='string'?v:v?.DEFAULT??null;}
  getNNP(word:string):Result{
    const parts=[...word].filter(c=>isAlpha(c)).map(c=>this.gold(upper(c)));
    if(parts.some(p=>p===null))return [null,null];
    const ps=applyStress(parts.join(''),0)!;
    const at=ps.lastIndexOf(SECONDARY);
    return [at<0?ps:ps.slice(0,at)+PRIMARY+ps.slice(at+1),3];
  }
  specialCase(word:string,stress:number|null,ctx:Context):Result{
    if(word in SYMBOLS)return this.lookup(SYMBOLS[word],null,ctx);
    const parts=word.replace(/^\.+|\.+$/g,'').split('.');
    if(parts.length>1&&isAlpha(word.replaceAll('.',''))&&Math.max(...word.split('.').map(p=>p.length))<3)return this.getNNP(word);
    if(word==='a'||word==='A')return ['ɐ',4];
    if(word==='am'||word==='Am'||word==='AM'){
      if(ctx.futureVowel===null||word!=='am'||(stress!==null&&stress>0))return [this.gold('am'),4];
      return ['ɐm',4];
    }
    if(word==='an'||word==='An'||word==='AN')return ['ɐn',4];
    if(word==='I')return [SECONDARY+'I',4];
    if(word==='to'||word==='To'||word==='TO')return [ctx.futureVowel===null?this.gold('to'):ctx.futureVowel?'tʊ':'tə',4];
    if(word==='in'||word==='In'||word==='IN')return [(ctx.futureVowel===null?PRIMARY:'')+'ɪn',4];
    if(word==='the'||word==='The'||word==='THE')return [ctx.futureVowel===true?'ði':'ðə',4];
    if(word==='used'||word==='Used'||word==='USED'){
      const entry=this.golds.get('used');
      if(entry&&typeof entry==='object')return [(ctx.futureTo?entry.VBD:entry.DEFAULT)??null,4];
    }
    return [null,null];
  }
  isKnown(word:string):boolean{
    if(this.golds.has(word)||word in SYMBOLS||this.silvers.has(word))return true;
    if(!isAlpha(word)||!isLexiconChars(word))return false;
    if(word.length===1)return true;
    if(word===upper(word)&&this.golds.has(lower(word)))return true;
    return word.slice(1)===upper(word.slice(1));
  }
  lookup(word:string,stress:number|null,ctx:Context|null):Result{
    if(word===upper(word)&&!this.golds.has(word))word=lower(word);
    let entry=this.golds.get(word),rating=4;
    if(entry===undefined){entry=this.silvers.get(word);rating=3;}
    let ps:string|null=null;
    if(typeof entry==='string')ps=entry;
    else if(entry){
      const tag=ctx&&ctx.futureVowel===null&&'None' in entry?'None':ctx?.tag&&ctx.tag in entry?ctx.tag:'DEFAULT';
      ps=entry[tag]??entry.DEFAULT??null;
    }
    if(ps===null){const nnp=this.getNNP(word);if(nnp[0]!==null)return nnp;}
    return [applyStress(ps,stress),rating];
  }
  private s(stem:string|null){
    if(!stem)return null;
    const last=stem.at(-1)!;
    return 'ptkfθ'.includes(last)?stem+'s':'szʃʒʧʤ'.includes(last)?stem+'ᵻz':stem+'z';
  }
  stemS(word:string,stress:number|null,ctx:Context|null):Result{
    if(word.length<3||!word.endsWith('s'))return [null,null];
    let stem:string;
    if(!word.endsWith('ss')&&this.isKnown(word.slice(0,-1)))stem=word.slice(0,-1);
    else if((word.endsWith("'s")||(word.length>4&&word.endsWith('es')&&!word.endsWith('ies')))&&this.isKnown(word.slice(0,-2)))stem=word.slice(0,-2);
    else if(word.length>4&&word.endsWith('ies')&&this.isKnown(word.slice(0,-3)+'y'))stem=word.slice(0,-3)+'y';
    else return [null,null];
    const [ps,rating]=this.lookup(stem,stress,ctx);
    return [this.s(ps),rating];
  }
  private ed(stem:string|null){
    if(!stem)return null;
    const last=stem.at(-1)!;
    if('pkfθʃsʧ'.includes(last))return stem+'t';
    if(last==='d')return stem+'ᵻd';
    if(last!=='t')return stem+'d';
    if(stem.length<2)return stem+'ɪd';
    if(US_TAUS.has(stem.at(-2)!))return stem.slice(0,-1)+'ɾᵻd';
    return stem+'ᵻd';
  }
  stemEd(word:string,stress:number|null,ctx:Context|null):Result{
    if(word.length<4||!word.endsWith('d'))return [null,null];
    let stem:string;
    if(!word.endsWith('dd')&&this.isKnown(word.slice(0,-1)))stem=word.slice(0,-1);
    else if(word.length>4&&word.endsWith('ed')&&!word.endsWith('eed')&&this.isKnown(word.slice(0,-2)))stem=word.slice(0,-2);
    else return [null,null];
    const [ps,rating]=this.lookup(stem,stress,ctx);
    return [this.ed(ps),rating];
  }
  private ing(stem:string|null){
    if(!stem)return null;
    if(stem.length>1&&stem.at(-1)==='t'&&US_TAUS.has(stem.at(-2)!))return stem.slice(0,-1)+'ɾɪŋ';
    return stem+'ɪŋ';
  }
  stemIng(word:string,stress:number|null,ctx:Context|null):Result{
    if(word.length<5||!word.endsWith('ing'))return [null,null];
    let stem:string;
    if(word.length>5&&this.isKnown(word.slice(0,-3)))stem=word.slice(0,-3);
    else if(this.isKnown(word.slice(0,-3)+'e'))stem=word.slice(0,-3)+'e';
    else if(word.length>5&&/([bcdgklmnprstvxz])\1ing$|cking$/.test(word)&&this.isKnown(word.slice(0,-4)))stem=word.slice(0,-4);
    else return [null,null];
    const [ps,rating]=this.lookup(stem,stress,ctx);
    return [this.ing(ps),rating];
  }
  getWord(word:string,stress:number|null,ctx:Context):Result{
    const special=this.specialCase(word,stress,ctx);
    if(special[0]!==null)return special;
    const wl=lower(word);
    if(word.length>1&&isAlpha(word.replaceAll("'",''))&&word!==wl&&!this.golds.has(word)&&!this.silvers.has(word)
      &&(word===upper(word)||word.slice(1)===lower(word.slice(1)))
      &&(this.golds.has(wl)||this.silvers.has(wl)||[this.stemS,this.stemEd,this.stemIng].some(fn=>fn.call(this,wl,stress,ctx)[0]!==null)))word=wl;
    if(this.isKnown(word))return this.lookup(word,stress,ctx);
    if(word.endsWith("s'")&&this.isKnown(word.slice(0,-2)+"'s"))return this.lookup(word.slice(0,-2)+"'s",stress,ctx);
    if(word.endsWith("'")&&this.isKnown(word.slice(0,-1)))return this.lookup(word.slice(0,-1),stress,ctx);
    for(const fn of [this.stemS,this.stemEd])
      {const r=fn.call(this,word,stress,ctx);if(r[0]!==null)return r;}
    const r=this.stemIng(word,stress===null?.5:stress,ctx);
    return r[0]!==null?r:[null,null];
  }
  call(text:string,ctx:Context):Result{
    const word=text.replace(/[‘’]/g,"'").normalize('NFKC');
    const stress=word===lower(word)?null:word===upper(word)?2:.5;
    return this.getWord(word,stress,ctx);
  }
}

/** Training's espeak fallback (misaki EspeakFallback), for espeak output without tie marks. */
const E2M:[string,string][]=Object.entries({
  'ʔˌn̩':'ʔn','ʔn̩':'ʔn','aɪ':'I','aʊ':'W','dʒ':'ʤ','eɪ':'A','e':'A','tʃ':'ʧ','ɔɪ':'Y',
  'ʲo':'jo','ʲə':'jə','ʲ':'','ɚ':'əɹ','r':'ɹ','x':'k','ç':'k','ɐ':'ə','ɬ':'l','̃':'',
} as Record<string,string>).sort((a,b)=>b[0].length-a[0].length);
async function espeak(word:string):Promise<string|null>{
  let ps=(await phonemize(word,'en-us')).join(' ').trim();
  if(!ps)return null;
  ps=ps.replace(/əl(?=$|\s)/g,'ᵊl');
  for(const [from,to] of E2M)ps=ps.replaceAll(from,to);
  ps=ps.replace(/(\S)̩/gu,'ᵊ$1').replaceAll('̩','');
  ps=ps.replaceAll('oʊ','O').replaceAll('ɜːɹ','ɜɹ').replaceAll('ɜː','ɜɹ').replaceAll('ɪə','iə').replaceAll('ː','').replaceAll('o','ɔ');
  return ps.replaceAll('ɾ','T').replaceAll('ʔ','t');
}

class Fallback{
  private memo=new Map<string,string>();
  constructor(private cmu:Record<string,string>){}
  private fromCmu(word:string):string|null{
    const w=lower(word);
    if(w in this.cmu)return this.cmu[w];
    if(w.endsWith("'s")&&w.slice(0,-2) in this.cmu){
      const stem=this.cmu[w.slice(0,-2)],last=stem.at(-1)!;
      return stem+('ptkfθ'.includes(last)?'s':'szʃʒʧʤ'.includes(last)?'ᵻz':'z');
    }
    return null;
  }
  private async word(word:string):Promise<string>{
    const ps=this.fromCmu(word);
    if(ps===null&&word.includes('-'))return (await Promise.all(word.split('-').filter(Boolean).map(p=>this.word(p)))).join(' ');
    if(ps)return ps;
    if(!this.memo.has(word))this.memo.set(word,await espeak(word)??'');
    return this.memo.get(word)!;
  }
  async say(text:string):Promise<string|null>{
    const t=text.replace(/[øØßæÆœŒłŁđĐ’]/g,c=>({ø:'o',Ø:'O',ß:'ss',æ:'ae',Æ:'AE',œ:'oe',Œ:'OE',ł:'l',Ł:'L',đ:'d',Đ:'D','’':"'"}[c]!))
      .normalize('NFKD').replace(/\p{M}/gu,'');
    const out:string[]=[];
    for(const m of t.matchAll(/(\d+)|([A-Za-z'\-.]+)|(.)/gs)){
      if(m[1])out.push((await Promise.all([...m[1]].map(d=>this.word(DIGITS[Number(d)])))).join(' '));
      else if(m[2]){const w=m[2].replace(/^['\-.]+|['\-.]+$/g,'');if(w)out.push(await this.word(w));}
    }
    const ps=out.filter(Boolean).join(' ');
    return ps||null;
  }
}

type Token={text:string;phonemes:string|null;head:boolean};
const CONTRACTION=/(?<=\p{L})(n't|'s|'m|'re|'ve|'ll|'d)$/iu;
const SUBTOKEN=/^['‘’]+|\p{Lu}(?=\p{Lu}\p{Ll})|(?:^-)?(?:\d?[,.]?\d)+|[-_]+|['‘’]{2,}|\p{L}*?(?:['‘’]\p{L})*?\p{Ll}(?=\p{Lu})|\p{L}+(?:['‘’]\p{L})*|[^-_\p{L}'‘’\d]|['‘’]+$/gu;

/** spaCy-like split of one whitespace-free chunk: leading/trailing punctuation, contractions, hyphens. */
function splitChunk(chunk:string):{pre:string[];word:string[];post:string[]}{
  const pre:string[]=[],post:string[]=[];
  let s=chunk;
  while(s&&/^[^\p{L}\p{N}'‘’$£€]/u.test(s)){pre.push(s[0]);s=s.slice(1);}
  while(s&&/[^\p{L}\p{N}'‘’%]$/u.test(s)){post.unshift(s.at(-1)!);s=s.slice(0,-1);}
  const pieces:string[]=[];
  for(const part of s.split(/(-)/)){
    if(!part)continue;
    const m=part.match(CONTRACTION);
    const base=m?part.slice(0,-m[0].length):part;
    for(const sub of base.match(SUBTOKEN)??[])pieces.push(sub);
    if(m)pieces.push(m[0]);
  }
  return {pre,word:pieces,post};
}
function punct(c:string,opening:boolean):string{
  if(c==='"')return opening?'“':'”';
  if(c==='-'||c==='–')return '—';
  if(c==='('||c===')')return c;
  return PUNCTS.has(c)?c:'';
}

export class JackG2P{
  private lexicon:Lexicon;private fallback:Fallback;
  constructor(data:JackLexiconData){this.lexicon=new Lexicon(data);this.fallback=new Fallback(data.cmu);}

  private context(ctx:Context,ps:string|null,text:string):Context{
    let vowel=ctx.futureVowel;
    if(ps)for(const c of ps){
      if(VOWELS.has(c)||CONSONANTS.has(c)||NON_QUOTE_PUNCTS.has(c)){vowel=NON_QUOTE_PUNCTS.has(c)?null:VOWELS.has(c);break;}
    }
    return {futureVowel:vowel,futureTo:text==='to'||text==='To'||text==='TO'};
  }
  /** misaki's resolution of one whitespace-free word made of several sub-tokens. */
  private async word(tokens:Token[],ctx:Context):Promise<[string,Context]>{
    if(tokens.length===1){
      const tk=tokens[0];
      let [ps]=this.lexicon.call(tk.text,ctx);
      if(ps===null&&!tk.text.split('').every(c=>SUBTOKEN_JUNKS.has(c)))ps=await this.fallback.say(tk.text);
      return [ps??'',this.context(ctx,ps,tk.text)];
    }
    let left=0,right=tokens.length,fallback=false;
    while(left<right){
      const text=tokens.slice(left,right).map(t=>t.text).join('');
      const unresolved=tokens.slice(left,right).every(t=>t.phonemes===null);
      const [ps]=unresolved?this.lexicon.call(text,ctx):[null];
      if(ps!==null){
        tokens[left].phonemes=ps;for(const t of tokens.slice(left+1,right))t.phonemes='';
        ctx=this.context(ctx,ps,text);right=left;left=0;
      }else if(left+1<right)left++;
      else{
        right--;const tk=tokens[right];
        if(tk.phonemes===null){
          if([...tk.text].every(c=>SUBTOKEN_JUNKS.has(c)))tk.phonemes='';
          else{fallback=true;break;}
        }
        left=0;
      }
    }
    const whole=tokens.map(t=>t.text).join('');
    if(fallback){const ps=await this.fallback.say(whole);return [ps??'',this.context(ctx,ps,whole)];}
    const kinds=new Set([...whole].filter(c=>!SUBTOKEN_JUNKS.has(c)).map(c=>/\p{L}/u.test(c)?0:/\d/.test(c)?1:2));
    const prespace=whole.includes('/')||kinds.size>1;
    if(!prespace){
      const indices=tokens.map((t,i)=>({p:t.phonemes!.includes(PRIMARY)?1:0,w:stressWeight(t.phonemes!),i})).filter(x=>tokens[x.i].phonemes);
      if(indices.length===2&&tokens[indices[0].i].text.length===1){const t=tokens[indices[1].i];t.phonemes=applyStress(t.phonemes,-.5);}
      else if(indices.length>=2&&indices.reduce((n,x)=>n+x.p,0)>Math.floor((indices.length+1)/2)){
        indices.sort((a,b)=>a.p-b.p||a.w-b.w||a.i-b.i);
        for(const x of indices.slice(0,Math.floor(indices.length/2)))tokens[x.i].phonemes=applyStress(tokens[x.i].phonemes,-.5);
      }
    }
    return [tokens.map(t=>t.phonemes).filter(Boolean).join(prespace?' ':''),ctx];
  }

  /** One phrase -> the phoneme string the model reads (before vocabulary filtering). */
  async phonemize(text:string):Promise<string>{
    const s=text.normalize('NFKC').replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/…/g,'...').replace(/—/g,' - ').replace(/:/g,',')
      .replace(/[_*`^|\\/[\]{}<>]/g,' ').replace(/\s+([.,!?;])/g,'$1').replace(/\s{2,}/g,' ').trim();
    const chunks=s.split(' ').filter(Boolean).map(splitChunk);
    const out:string[]=new Array(chunks.length).fill('');
    let ctx:Context={futureVowel:null,futureTo:false};
    let quoteOpen=false;
    const opening=chunks.map(c=>c.pre.map(ch=>{if(ch==='"')quoteOpen=!quoteOpen;return punct(ch,quoteOpen);}).join('')+'\u0000'+c.post.map(ch=>{if(ch==='"')quoteOpen=!quoteOpen;return punct(ch,quoteOpen);}).join(''));
    for(let i=chunks.length-1;i>=0;i--){
      const [pre,post]=opening[i].split('\u0000');
      if(post)ctx=this.context(ctx,post,post);
      let ps='';
      if(chunks[i].word.length){
        // The previous word, unless punctuation separates it from this one.
        const prev=i>0&&!chunks[i-1].post.length&&!chunks[i].pre.length?lower(chunks[i-1].word.join('')):null;
        [ps,ctx]=await this.word(chunks[i].word.map(text=>({text,phonemes:null,head:true})),{...ctx,tag:guessTag(chunks[i].word.join(''),prev)});
      }
      if(pre)ctx=this.context(ctx,pre,pre);
      out[i]=pre+ps+post;
    }
    return out.filter(Boolean).join(' ').replaceAll('ɾ','T').replaceAll('ʔ','t');
  }
}

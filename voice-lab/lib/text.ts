/** English speech preparation. Baseline preserves the upstream sentence strategy;
 * enhanced adds content-preserving document normalization and phrase boundaries.
 * Both are browser adaptations, not a claim of exact Python/eSpeak parity. */
export type Pipeline = 'original' | 'enhanced';
const small = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
export function numberWords(raw: string | number): string {
  const value = String(raw).replaceAll(',', '');
  if (value.startsWith('-')) return 'negative ' + numberWords(value.slice(1));
  if (value.includes('.')) { const [a,b] = value.split('.'); return numberWords(a || '0') + ' point ' + [...b].map(d => small[Number(d)]).join(' '); }
  if (!/^\d+$/.test(value)) return value;
  const n = BigInt(value);
  if (n < 20n) return small[Number(n)];
  if (n < 100n) return tens[Number(n / 10n)] + (n % 10n ? '-' + small[Number(n % 10n)] : '');
  if (n < 1000n) return small[Number(n / 100n)] + ' hundred' + (n % 100n ? ' ' + numberWords(String(n % 100n)) : '');
  for (const [scale,name] of [[1000000000000000000n,'quintillion'],[1000000000000000n,'quadrillion'],[1000000000000n,'trillion'],[1000000000n,'billion'],[1000000n,'million'],[1000n,'thousand']] as const) {
    if (n >= scale) return numberWords(String(n / scale)) + ' ' + name + (n % scale ? ' ' + numberWords(String(n % scale)) : '');
  }
  return value;
}
export function ordinal(raw: string): string {
  const words = numberWords(raw);
  const exceptions: Record<string,string> = {one:'first',two:'second',three:'third',five:'fifth',eight:'eighth',nine:'ninth',twelve:'twelfth'};
  return words.replace(/[a-z]+$/, word => exceptions[word] || (word.endsWith('y') ? word.slice(0,-1)+'ieth' : word+'th'));
}
const abbr: Record<string,string> = {dr:'Doctor',mr:'Mister',mrs:'Misses',ms:'Ms',prof:'Professor',fig:'Figure',figs:'Figures',pp:'pages',ch:'chapter',sec:'section',jan:'January',feb:'February',mar:'March',apr:'April',jun:'June',jul:'July',aug:'August',sep:'September',sept:'September',oct:'October',nov:'November',dec:'December'};
const units: Record<string,string> = {km:'kilometers',kg:'kilograms',mg:'milligrams',ml:'milliliters',gb:'gigabytes',mb:'megabytes',kb:'kilobytes',tb:'terabytes',ghz:'gigahertz',mhz:'megahertz',khz:'kilohertz',hz:'hertz',mph:'miles per hour',kph:'kilometers per hour',ms:'milliseconds',ns:'nanoseconds'};
function currency(symbol: string,raw: string,enhanced: boolean): string {
  const names: Record<string,string> = {'$':'dollar','€':'euro','£':'pound','₹':'rupee','¥':'yen'};
  const amount = raw.replaceAll(',',''); const [whole,fraction=''] = amount.split('.');
  const unit = names[symbol];
  if (enhanced && fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) return numberWords(amount)+' '+unit+'s';
  const cents = Number(fraction.slice(0,2).padEnd(2,'0'));
  const minor = symbol === '₹' ? (cents === 1 ? 'paisa' : 'paise') : symbol === '£' ? (cents === 1 ? 'penny' : 'pence') : (cents === 1 ? 'cent' : 'cents');
  return numberWords(whole)+' '+unit+(Number(whole) === 1 ? '' : 's')+(cents ? ' and '+numberWords(cents)+' '+minor : '');
}
function yearWords(raw: string): string {
  const n=Number(raw); return n>=2010&&n<=2099 ? 'twenty '+numberWords(n%100) : n>=1900&&n<=1999 ? 'nineteen '+(n%100 ? numberWords(n%100) : 'hundred') : numberWords(raw);
}
export function normalize(text: string, pipeline: Pipeline): string {
  const enhanced = pipeline === 'enhanced';
  let s=text.normalize('NFC').replace(/<[^>]+>/g,' ').replace(/[“”]/g,'"').replace(/[‘’]/g,"'");
  if (enhanced) {
    s=s.replace(/https?:\/\/(\S+)|www\.(\S+)/gi,(_,a,b)=> {const value=a||b;const punctuation=value.match(/[.!?,;:]+$/)?.[0]||'';return value.slice(0,value.length-punctuation.length).replace(/\./g,' dot ').replace(/\//g,' slash ').replace(/[-_]/g,' ')+punctuation;});
    s=s.replace(/\b([\w.+-]+)@([\w.-]+\.\w+)\b/g,(_,a,b)=>a.replace(/[._+]/g,' ')+' at '+b.replace(/\./g,' dot '));
    s=s.replace(/\b(Dr|Mr|Mrs|Ms|Prof|Fig|Figs|pp|ch|sec|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\./gi,(_,a)=>abbr[a.toLowerCase()]);
    s=s.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})\b/gi,(_,m,d,y)=>`${m} ${ordinal(d)}, ${yearWords(y)}`);
    s=s.replace(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[ \t]*(a\.?m\.?|p\.?m\.?)(?=\s|$|[,.!?]))?/gi,(_,h,m,sec,suffix)=>numberWords(h)+(Number(m)?' '+(Number(m)<10?'oh ':'')+numberWords(m):suffix?'':' o clock')+(sec?' and '+numberWords(sec)+' seconds':'')+(suffix?' '+suffix[0].toLowerCase()+' m':''));
  } else {
    s=s.replace(/https?:\/\/\S+|www\.\S+/g,'').replace(/\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/gi,'');
    s=s.replace(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?\b/gi,(_,h,m,_sec,suffix)=>numberWords(h)+(Number(m)?' '+(Number(m)<10?'oh ':'')+numberWords(m):suffix?'':' hundred')+(suffix?' '+suffix.toLowerCase():''));
  }
  s=s.replace(/([$€£₹¥])\s*(\d+(?:,\d{3})*(?:\.\d+)?)/g,(_,symbol,value)=>currency(symbol,value,enhanced));
  s=s.replace(/(?<![\w\d])(-?\d+(?:\.\d+)?)[eE]([+-]?\d+)/g,(_,a,b)=>numberWords(a)+' times ten to the '+numberWords(String(Number(b))));
  s=s.replace(/\b(\d+(?:\.\d+)?)\s*(km|kg|mg|ml|gb|mb|kb|tb|ghz|mhz|khz|hz|mph|kph|ms|ns)\b/gi,(_,n,u)=>numberWords(n)+' '+units[u.toLowerCase()]);
  s=s.replace(/(-?\d+(?:\.\d+)?)\s*%/g,(_,n)=>numberWords(n)+' percent');
  s=s.replace(/\b(\d+)(st|nd|rd|th)\b/gi,(_,n)=>ordinal(n));
  s=s.replace(/\b(\d+)\/(\d+)\b/g,(_,a,b)=>Number(b)===0?a+' over zero':numberWords(a)+' '+(b==='2'?(a==='1'?'half':'halves'):b==='4'?(a==='1'?'quarter':'quarters'):ordinal(b)+(a==='1'?'':'s')));
  s=s.replace(/\b([a-zA-Z][a-zA-Z\d]*)-(\d+(?:\.\d+)*)/g,(_,a,b)=>a+' '+b.split('.').map(numberWords).join(' point '));
  s=s.replace(/\b[vV]?(\d+(?:\.\d+){2,})\b/g,(_,v)=>v.split('.').map(numberWords).join(' point '));
  s=s.replace(/(?<!\w)(\d+)-(\d+)(?!\w)/g,(_,a,b)=>numberWords(a)+' to '+numberWords(b));
  s=s.replace(/(?<![\w.])(-?)\.(\d+)/g,'$10.$2');
  s=s.replace(/(?<![a-zA-Z])(-?\d+(?:,\d{3})*(?:\.\d+)?)/g,(_,n)=>numberWords(n));
  if (!enhanced) s=s.replace(/\bcan't\b/gi,'cannot').replace(/\bwon't\b/gi,'will not').replace(/n't\b/g,' not').replace(/\bit's\b/gi,'it is').toLowerCase();
  // Keep blank lines as paragraph boundaries; a wrapped line is still one thought.
  return enhanced ? s.replace(/\r\n?/g,'\n').split(/\n[ \t]*\n+/).map(p=>p.replace(/\s+/g,' ').trim()).filter(Boolean).join('\n\n') : s.replace(/\s+/g,' ').trim();
}
function punctuate(s: string): string { return /[.!?,;:]$/.test(s) ? s : s+','; }
export function sentenceChunks(text: string,maxLength=400): string[] {
  const sentences:string[]=[]; let start=0;
  for(let i=0;i<text.length;i++) {
    if(!/[.!?]/.test(text[i])) continue;
    if(text[i]==='.') {
      if(/\d/.test(text[i-1]||'')&&/\d/.test(text[i+1]||'')) continue;
      const token=text.slice(0,i).match(/([a-z]+)$/i)?.[1].toLowerCase();
      if(token && (token in abbr || token==='al'||token==='p')) continue;
      if(token==='a' && text[i+1]?.toLowerCase()==='m') continue;
      if(token==='m'&&/\b[ap]\.m$/i.test(text.slice(0,i))&&/^[a-z]/.test(text.slice(i+1).trim()))continue;
    }
    if(i===text.length-1||/\s/.test(text[i+1])) {sentences.push(text.slice(start,i+1));start=i+1;}
  }
  if(start<text.length)sentences.push(text.slice(start));
  const chunks:string[]=[];
  for(const sentence of sentences) {
    let chunk='';
    for(const word of sentence.trim().split(/\s+/)) {
      if(!word)continue;
      if(chunk && chunk.length+word.length+1>maxLength){chunks.push(punctuate(chunk));chunk='';}
      chunk+=(chunk?' ':'')+word;
    }
    if(chunk)chunks.push(punctuate(chunk));
  }
  return chunks;
}
export type Boundary = 'continuation' | 'clause' | 'sentence' | 'question' | 'hesitation' | 'paragraph' | 'end';
export type SpeechPhrase = {text:string;boundary:Boundary};

function ending(text:string):Boundary {
  const tail=text.replace(/["')\]]+$/g,'');
  if(/(?:\.{3}|…)$/.test(tail))return 'hesitation';
  if(/\?$/.test(tail))return 'question';
  if(/[.!]$/.test(tail))return 'sentence';
  if(/[,;:—]$/.test(tail))return 'clause';
  return 'end';
}
function naturalSentences(text:string):string[] {
  const sentences:string[]=[];let start=0;
  for(const match of text.matchAll(/[.!?…]+["')\]]*(?=\s|$)/g)){
    const end=match.index!+match[0].length;
    const prefix=text.slice(start,end);
    // Initials and initialisms are not sentence boundaries.
    if(match[0]==='.'&&/(?:\b[A-Z]\.|(?:[A-Za-z]\.){2,})$/.test(prefix))continue;
    sentences.push(prefix.trim());start=end;
  }
  if(text.slice(start).trim())sentences.push(text.slice(start).trim());
  return sentences;
}
function expressivePhrases(text:string):SpeechPhrase[] {
  const phrases:SpeechPhrase[]=[];
  const paragraphs=text.split('\n\n');
  for(let p=0;p<paragraphs.length;p++){
    for(const sentence of naturalSentences(paragraphs[p])){
      let rest=sentence;
      while(rest.length>(phrases.length===0?110:210)){
        const first=phrases.length===0,min=first?40:85,max=first?125:210;
        const punctuation=[...rest.matchAll(/[,;:—]\s+/g)].map(m=>m.index!+m[0].length).filter(i=>i>=min&&i<=max);
        const clauses=[...rest.matchAll(/\s+(?=(?:and|but|because|while|so|although|where|which)\s)/gi)].map(m=>m.index!+m[0].length).filter(i=>i>=min&&i<=max);
        let cut=punctuation.at(-1)??clauses.at(-1)??-1;
        // Give intact sentences more context instead of forcing a short first chunk.
        if(cut<0&&rest.length<=220)break;
        const forced=cut<0;
        if(forced)cut=rest.lastIndexOf(' ',210);
        if(cut<1)break;
        const piece=rest.slice(0,cut).trim();
        phrases.push({text:punctuate(piece),boundary:forced?'continuation':'clause'});
        rest=rest.slice(cut).trim();
      }
      if(rest){const boundary=ending(rest);phrases.push({text:boundary==='end'?rest+'.':rest,boundary});}
    }
    if(p<paragraphs.length-1&&phrases.length)phrases[phrases.length-1].boundary='paragraph';
  }
  return phrases;
}
export function planText(raw:string,pipeline:Pipeline,continuation=false):{text:string;chunks:string[];phrases:SpeechPhrase[]} {
  if(!raw.trim())throw new Error('Enter some text to speak.');
  if(raw.length>1500)throw new Error('Please use 1,500 characters or fewer.');
  if(/\S{180,}/u.test(raw))throw new Error('Please shorten the unbroken word or link (maximum 180 characters).');
  const text=normalize(raw,pipeline);
  if(!/[\p{L}\p{N}]/u.test(text))throw new Error('Enter at least one spoken word or number.');
  if(pipeline==='original'){const chunks=sentenceChunks(text);return {text,chunks,phrases:chunks.map(text=>({text,boundary:ending(text)}))};}
  const phrases=expressivePhrases(text);
  // An unfinished live phrase is continuing speech, not an invented sentence end.
  const last=phrases.at(-1);
  if(continuation&&last?.boundary==='end'){
    last.text=last.text.slice(0,-1)+',';last.boundary='continuation';
  }
  return {text,chunks:phrases.map(p=>p.text),phrases};
}

import { normalize, planText, sentenceChunks } from './text';

export type SpeechPhrase={text:string;start:number;end:number};
export type PhraseCue={at:number;until:number;start:number;end:number};
export type Transcript={text:string;cues:PhraseCue[]};
export type TranscriptPlayback={text:string;cues:PhraseCue[];cursor:number;end:number;active:PhraseCue|null};
export type TranscriptView={text:string;start:number};

function streamingClauses(sentence:string):string[]{
  const clauses:string[]=[];
  let rest=sentence;
  while(rest.length>280){
    const punctuation=[...rest.matchAll(/[,;:\u2014]\s+/g)].map(match=>match.index+match[0].length);
    const conjunctions=[...rest.matchAll(/\s+(?=(?:and|but|because|when|while|so|although|where|which)\s)/gi)].map(match=>match.index+match[0].length);
    const natural=punctuation.filter(at=>at>=100&&at<=260).at(-1)??conjunctions.filter(at=>at>=100&&at<=260).at(-1);
    const cut=natural??rest.lastIndexOf(' ',260);
    if(cut<1)break;
    clauses.push(rest.slice(0,cut).trim());rest=rest.slice(cut).trim();
  }
  if(rest)clauses.push(rest);
  return clauses;
}

export function speechPhrases(text:string):SpeechPhrase[]{
  planText(text,'enhanced');
  const phrases:SpeechPhrase[]=[];
  for(const paragraph of text.matchAll(/\S[\s\S]*?(?=\r?\n[\t ]*\r?\n|$)/g)){
    const words=[...paragraph[0].matchAll(/\S+/g)];
    let cursor=0;
    for(const sentence of sentenceChunks(paragraph[0],1500).flatMap(streamingClauses)){
      const count=sentence.split(/\s+/).length;
      const last=words[cursor+count-1];
      const end=paragraph.index+last.index+last[0].length;
      const start=phrases.at(-1)?.end??0;
      const phrase=text.slice(start,end);
      if(/[\p{L}\p{N}]/u.test(normalize(phrase,'enhanced'))){
        phrases.push({text:phrase.trim(),start,end});
      }else if(phrases.length){
        const previous=phrases[phrases.length-1];
        previous.text+=phrase;previous.end=end;
      }
      cursor+=count;
    }
  }
  if(!phrases.length)throw new Error('Enter at least one spoken word or number.');
  phrases[phrases.length-1].end=text.length;
  return phrases;
}

export function phraseCue(pcm:Float32Array,phrase:SpeechPhrase):PhraseCue{
  let first=-1,last=0;
  for(let start=0;start<pcm.length;start+=120){
    const end=Math.min(start+120,pcm.length);
    let energy=0;
    for(let i=start;i<end;i++)energy+=pcm[i]*pcm[i];
    if(Math.sqrt(energy/(end-start))>=.00035){
      if(first<0)first=start;
      last=end;
    }
  }
  return {at:Math.max(0,first)/24000,until:(first<0?pcm.length:last)/24000,start:phrase.start,end:phrase.end};
}

export function playbackFor(text:string):TranscriptPlayback{
  return {text,cues:[],cursor:0,end:0,active:null};
}

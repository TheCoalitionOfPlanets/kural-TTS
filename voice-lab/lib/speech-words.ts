import { normalize, planText } from './text';

export type SpeechWord={text:string;end:number};
export type WordCue={at:number;end:number};
export type Transcript={text:string;cues:WordCue[]};

export function speechWords(text:string):SpeechWord[]{
  planText(text,'enhanced');
  const words:SpeechWord[]=[];
  let start=0;
  for(const match of text.matchAll(/\S+/g)){
    const end=match.index+match[0].length;
    if(/[\p{L}\p{N}]/u.test(normalize(match[0],'enhanced'))){
      words.push({text:text.slice(start,end).trim(),end});
      start=end;
    }else if(words.length){
      const previous=words[words.length-1];
      previous.text+=text.slice(start,end);
      previous.end=end;start=end;
    }
  }
  if(words.length)words[words.length-1].end=text.length;
  return words;
}

export function speechOnset(pcm:Float32Array):number{
  for(let start=0;start<pcm.length;start+=120){
    const end=Math.min(start+120,pcm.length);
    let energy=0;
    for(let i=start;i<end;i++)energy+=pcm[i]*pcm[i];
    if(Math.sqrt(energy/(end-start))>=.00035)return start/24000;
  }
  return 0;
}

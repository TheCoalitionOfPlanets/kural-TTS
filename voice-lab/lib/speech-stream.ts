export type SpeechPhrase={text:string;start:number;end:number};
export type PhraseCue={at:number;until:number;start:number;end:number};
export type TranscriptPlayback={cues:PhraseCue[];cursor:number;end:number;active:PhraseCue|null};

function phraseCue(pcm:Float32Array,phrase:SpeechPhrase):PhraseCue{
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

/** English syllable estimate. Spoken length tracks syllables far better than characters. */
function syllables(word:string):number{
  const letters=word.toLowerCase().replace(/[^a-z]/g,'');
  if(!letters)return 1;
  const groups=letters.match(/[aeiouy]+/g)?.length??1;
  // A silent final "e" adds a letter group but no beat.
  return Math.max(1,groups-(/[^aeiou]e$/.test(letters)?1:0));
}
/** Extra beats for the pause a mid-phrase mark introduces. */
function pauseBeats(word:string):number{
  const tail=word.replace(/["')\]]+$/,'');
  if(/[.!?\u2026]$/.test(tail))return 1;
  if(/[,;:\u2014]$/.test(tail))return .55;
  return 0;
}
/** Spreads one phrase's audible span over its words so the caption can follow the voice
 * word by word. The span is measured from the audio, so errors never accumulate past a
 * phrase; only the split inside it is estimated. */
export function wordCues(pcm:Float32Array,source:string,phrase:SpeechPhrase):PhraseCue[]{
  const span=phraseCue(pcm,phrase);
  const words=[...source.slice(phrase.start,phrase.end).matchAll(/\S+/g)];
  if(!words.length)return [span];
  const weights=words.map(word=>syllables(word[0])+.4+pauseBeats(word[0]));
  const total=weights.reduce((sum,weight)=>sum+weight,0);
  const cues:PhraseCue[]=[];
  let at=span.at;
  for(let i=0;i<words.length;i++){
    const until=i===words.length-1?span.until:at+(span.until-span.at)*weights[i]/total;
    cues.push({at,until,start:phrase.start+words[i].index,end:phrase.start+words[i].index+words[i][0].length});
    at=until;
  }
  return cues;
}

export function playbackFor():TranscriptPlayback{
  return {cues:[],cursor:0,end:0,active:null};
}

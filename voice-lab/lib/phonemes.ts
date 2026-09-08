import { phonemize } from 'phonemizer';

/** phonemizer.js drops punctuation, whereas upstream uses preserve_punctuation=True.
 * Convert the spoken spans locally and restore their punctuation in the phoneme stream.
 * Keep apostrophes inside words so contractions remain intact. */
export async function phonemesWithPunctuation(text:string):Promise<string> {
  const output:string[]=[];
  for(const part of text.split(/([;:,.!?¡¿—…"«»]+)/u)){
    if(!part.trim())continue;
    if(/^[;:,.!?¡¿—…"«»]+$/u.test(part))output.push(part);
    else output.push((await phonemize(part.trim(),'en-us')).join(' '));
  }
  return output.filter(Boolean).join(' ');
}

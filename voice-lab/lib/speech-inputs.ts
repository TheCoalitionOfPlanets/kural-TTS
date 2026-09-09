import {unzipSync} from 'fflate';
import {phonemesWithPunctuation} from './phonemes';
import {aliases} from './model';
export {aliases,MODEL,REVISION} from './model';
const symbols='$'+';:,.!?¡¿—…"«»"" '+'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'+"ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";
const vocab=new Map(Array.from(symbols).map((s,i)=>[s,i]));
function readVoices(buffer:ArrayBuffer):Record<string,Float32Array> {
  const files=unzipSync(new Uint8Array(buffer));const result:Record<string,Float32Array>={};
  for(const [name,bytes] of Object.entries(files)){
    if(!name.endsWith('.npy'))continue;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes[0]!==147||new TextDecoder().decode(bytes.slice(1,6))!=='NUMPY')throw new Error('Invalid voice archive.');
    const major=bytes[6]; const headerSize=major===1?view.getUint16(8,true):view.getUint32(8,true);const offset=(major===1?10:12)+headerSize;
    const header=new TextDecoder().decode(bytes.slice(major===1?10:12,offset));
    if(!/['"]descr['"]:\s*['"]<f4['"]/.test(header)||!/\(400,\s*256\)/.test(header))throw new Error('Unsupported voice embedding format.');
    result[name.replace(/\.npy$/,'')]=new Float32Array(bytes.slice(offset).buffer);
  }
  for(const name of Object.values(aliases))if(!result[name])throw new Error('Voice missing from the model archive.');
  return result;
}
export function createSpeechInputs(buffer:ArrayBuffer){
  const voices=readVoices(buffer);
  return async function prepareInputs(text:string,voice:string,speed=1,measure=true){
    const timings=measure;
const id=aliases[voice];
if(!id)throw new Error('Choose one of the eight available voices.');
const started=timings?performance.now():0;
const phones=await phonemesWithPunctuation(text);
const phonemized=timings?performance.now():0;
const spaced=(phones.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu)||[]).join(' ');
const tokens=[0,...Array.from(spaced).filter(c=>vocab.has(c)).map(c=>vocab.get(c)!),10,0];
if(tokens.length>510)throw new Error('This phrase has too many phonemes. Add punctuation or shorten the text.');
const row=Math.min(text.length,399);
const embedding=voices[id].slice(row*256,(row+1)*256);
const inputs={input_ids:{type:'int64' as const,data:BigInt64Array.from(tokens.map(BigInt)),dims:[1,tokens.length]},style:{type:'float32' as const,data:embedding,dims:[1,256]},speed:{type:'float32' as const,data:Float32Array.of((id==='expr-voice-4-m'?.9:.8)*speed),dims:[1]}};
const prepared=timings?performance.now():0;
    return {inputs,phones,tokens,phonemizeMs:phonemized-started,tensorMs:prepared-phonemized};
  };
}

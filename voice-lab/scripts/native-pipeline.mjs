// Compile the same shared speech pipeline for native and browser verification.
import {build} from 'esbuild';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';

export async function buildNativePipeline(directory){
  await mkdir(directory,{recursive:true});
  const contents=[
    "import {Tensor} from 'onnxruntime-common';",
    'import {createSpeechInputs,aliases} from '+JSON.stringify(resolve('lib/speech-inputs.ts'))+';',
    'export {planText} from '+JSON.stringify(resolve('lib/text.ts'))+';',
    'export {shapePhrase} from '+JSON.stringify(resolve('lib/prosody.ts'))+';',
    'export const voiceNames=Object.keys(aliases);',
    'let prepare;',
    'export function initializeVoices(buffer){prepare=createSpeechInputs(buffer);}',
    'export async function prepareInputs(text,voice,speed=1){',
    '  const {inputs,...metadata}=await prepare(text,voice,speed);',
    '  return {...metadata,feeds:Object.fromEntries(Object.entries(inputs).map(([name,input])=>[name,new Tensor(input.type,input.data,input.dims)]))};',
    '}',
  ].join('\n');
  const common={stdin:{contents,loader:'ts',resolveDir:process.cwd()},bundle:true,format:'esm',target:'es2022',logLevel:'silent'};
  const nodeFile=resolve(directory,'pipeline.node.mjs'),browserFile=resolve(directory,'pipeline.browser.mjs');
  await build({...common,platform:'node',packages:'external',outfile:nodeFile});
  await build({...common,platform:'browser',outfile:browserFile,external:['node:module','fs','path','module'],define:{'process.versions.node':'undefined'}});
  const hashes={};
  for(const name of ['tts.worker.ts','speech-inputs.ts','model.ts','phonemes.ts','text.ts','prosody.ts'])hashes[name]=createHash('sha256').update(await readFile(resolve('lib',name))).digest('hex');
  const manifest={sourceSha256:hashes,extraction:'Shared application input preparation, voice reader, text planner, phonemizer and audio shaping; benchmark Tensor adapter.',nodeFile,browserFile};
  await writeFile(resolve(directory,'pipeline-source.json'),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}

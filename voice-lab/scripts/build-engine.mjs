import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { madhanSource } from '../lib/madhan-source.mjs';
let madhanPreview;
try{madhanPreview=JSON.parse(await readFile(new URL('../.madhan-preview.json',import.meta.url),'utf8'));madhanSource(madhanPreview);}catch(error){if(error.code!=='ENOENT')throw error;}
for(const name of ['tts','webgpu','jack','madhan','qwen-browser'])await build({
  entryPoints:['lib/'+name+'.worker.ts'],outfile:'public/engine/'+name+'.worker.js',
  bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,
  // Node-only branches in the browser-compatible phonemizer are never entered.
  external:['node:module','fs','path','module'],
  define:{'process.versions.node':'undefined',...(name==='madhan'?{'__MADHAN_PREVIEW__':madhanPreview===undefined?'undefined':JSON.stringify(madhanPreview)}:{})},
  legalComments:'eof',logLevel:'info',
});
await build({entryPoints:['lib/native.worker.ts'],outfile:'public/engine/native.worker.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',logLevel:'info'});

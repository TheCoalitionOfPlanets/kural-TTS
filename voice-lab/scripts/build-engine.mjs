import { build } from 'esbuild';
for(const name of ['tts','webgpu','jack','finetuned','qwen-browser'])await build({
  entryPoints:['lib/'+name+'.worker.ts'],outfile:'public/engine/'+name+'.worker.js',
  bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,
  // Node-only branches in the browser-compatible phonemizer are never entered.
  external:['node:module','fs','path','module'],
  define:{'process.versions.node':'undefined'},
  legalComments:'eof',logLevel:'info',
});
await build({entryPoints:['lib/native.worker.ts'],outfile:'public/engine/native.worker.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',logLevel:'info'});

import {build} from 'esbuild';
export async function buildNative(){
  await build({entryPoints:['native/pipeline.ts'],outfile:'outputs/native/pipeline.mjs',bundle:true,platform:'node',packages:'external',format:'esm',target:'node24',logLevel:'warning'});
}
await buildNative();

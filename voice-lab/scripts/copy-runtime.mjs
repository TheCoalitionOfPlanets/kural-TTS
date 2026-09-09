import { mkdir,copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root=new URL('../',import.meta.url);
await mkdir(new URL('public/ort/',root),{recursive:true});
// ORT 1.29's /webgpu export loads Asyncify assets; /wasm uses the plain pair.
for(const name of ['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','ort-wasm-simd-threaded.asyncify.mjs','ort-wasm-simd-threaded.asyncify.wasm'])await copyFile(fileURLToPath(new URL('node_modules/onnxruntime-web/dist/'+name,root)),fileURLToPath(new URL('public/ort/'+name,root)));
console.log('Copied ONNX browser runtime.');

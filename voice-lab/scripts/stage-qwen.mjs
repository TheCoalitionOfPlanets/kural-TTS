// Runtime only for hosted builds; --local also stages both tuned Q7 bundles and their reference profiles,
// and points .env.local at the profiles, so the voices load from this machine instead of Hugging Face.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile,rename,rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {QWEN_VOICES,qwenModelUrl} from '../lib/qwen-source.mjs';

const {values}=parseArgs({options:{local:{type:'boolean'}}});
const root=new URL('../public/qwen-browser/',import.meta.url);
const assets=JSON.parse(await readFile(new URL('./qwen-runtime.json',import.meta.url),'utf8'));
const voicesDir=new URL('../work/voices/',import.meta.url);

// Large downloads over unreliable networks drop connections; retry each request before giving up.
async function retry(label,task){
  for(let attempt=1;;attempt++){
    try{return await task();}
    catch(error){
      if(attempt>=6)throw error;
      console.warn(`Retrying ${label} (attempt ${attempt + 1} of 6): ${error.cause?.code??error.message}`);
      await new Promise(resolve=>setTimeout(resolve,2000*attempt));
    }
  }
}

async function download(asset){
  const destination=asset.dest??new URL(asset.path,root);
  const valid=bytes=>bytes.length===asset.bytes&&createHash(asset.sha256?'sha256':'sha1').update(asset.sha256?'':`blob ${asset.bytes}\0`).update(bytes).digest('hex')===(asset.sha256??asset.blobId);
  try{if(valid(await readFile(destination)))return;}catch(error){if(error.code!=='ENOENT')throw error;}
  const bytes=await retry(asset.path,async()=>{
    const response=await fetch(asset.url,{signal:AbortSignal.timeout(600000)});
    if(!response.ok)throw new Error(`Qwen asset download failed: ${asset.path} (${response.status})`);
    const chunks=[];let size=0;
    for await(const chunk of response.body??[]){
      size+=chunk.length;
      if(size>asset.bytes)throw new Error('Oversized Qwen asset: '+asset.path);
      chunks.push(chunk);
    }
    const data=Buffer.concat(chunks,size);
    if(!valid(data))throw new Error('Qwen asset integrity check failed: '+asset.path);
    return data;
  });
  await mkdir(dirname(fileURLToPath(destination)),{recursive:true});
  const temporary=new URL(destination.href+'.'+process.pid+'.tmp');
  try{await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,destination);}
  finally{await rm(temporary,{force:true});}
}

if(values.local)for(const [key,voice] of Object.entries(QWEN_VOICES)){
  const {profile}=voice;
  assets.push({path:`${key}.json`,dest:new URL(`${key}.json`,voicesDir),url:`https://huggingface.co/${profile.repo}/resolve/${profile.revision}/reference.json`,bytes:profile.bytes,sha256:profile.sha256});
  const {repo,revision}=voice.model;
  const metadata=await retry(`${repo} metadata`,async()=>{
    const response=await fetch(`https://huggingface.co/api/models/${repo}/revision/${revision}?blobs=true`,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error('Could not read the pinned Qwen model metadata.');
    return response.json();
  });
  if(metadata.sha!==revision)throw new Error('Unexpected Qwen model revision.');
  for(const file of metadata.siblings){
    if(!file.rfilename.startsWith('q7/'))continue;
    const name=file.rfilename.slice(3);
    if(!(name.startsWith('parts/')||['manifest.json','tokenizer.json','LICENSE','README.md'].includes(name)))continue;
    if(name.includes('..')||!/^[-a-zA-Z0-9_./]+$/.test(name))throw new Error('Unexpected Qwen model path.');
    assets.push({path:`model/${key}/${name}`,url:qwenModelUrl(voice)+name,bytes:file.size,...(file.lfs?{sha256:file.lfs.sha256}:{blobId:file.blobId})});
  }
}
const queue=[...assets];
await Promise.all(Array.from({length:4},async()=>{for(let asset;(asset=queue.shift());)await download(asset);}));
if(values.local){
  // Loopback-only references make /api/clone serve these profiles and send the worker to model/<voice>/.
  const env=new URL('../.env.local',import.meta.url);
  let text='';
  try{text=await readFile(env,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  const missing=[['KURAL_QWEN_BROWSER_REFERENCE','madhan'],['KURAL_QWEN_BROWSER_REFERENCE_2','kavi']].filter(([name])=>!new RegExp(`^${name}=`,'m').test(text));
  if(missing.length)await writeFile(env,(text&&!text.endsWith('\n')?'\n':'')+missing.map(([name,key])=>`${name}=${fileURLToPath(new URL(key+'.json',voicesDir))}`).join('\n')+'\n',{flag:'a'});
}
console.log(values.local?'Pinned Qwen runtime, both tuned Q7 bundles and their profiles are ready on this machine.':'Pinned Qwen browser runtime is ready; weights load from Hugging Face.');

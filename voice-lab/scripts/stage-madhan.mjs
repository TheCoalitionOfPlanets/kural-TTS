// Stage only derived, listener-approved assets; original recordings/checkpoints stay private.
import {readFile,mkdir,mkdtemp,copyFile,rename,rm,readdir,writeFile,unlink} from 'node:fs/promises';
import {createReadStream,constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {APPROVED_MADHAN_MANIFEST,madhanSource} from '../lib/madhan-source.mjs';

const {values}=parseArgs({options:{source:{type:'string',default:'outputs/madhan/fp32-optimized'},destination:{type:'string',default:'public/madhan-preview'},config:{type:'string',default:'.madhan-preview.json'},disable:{type:'boolean'}}});
const config=resolve(values.config);
if(values.disable){
  try{madhanSource(JSON.parse(await readFile(config,'utf8')));await unlink(config);}catch(error){if(error.code!=='ENOENT')throw error;}
  console.log('Local preview disabled. Rebuild the worker to restore the public model source.');
}else{
  const source=resolve(values.source),manifestBytes=await readFile(join(source,'manifest.json'));
  if(createHash('sha256').update(manifestBytes).digest('hex')!==APPROVED_MADHAN_MANIFEST)throw new Error('Expected the listener-approved Madhan-6 FP32 manifest; other models cannot be staged.');
  const manifest=JSON.parse(manifestBytes),names=['diffusion.onnx','encoder.onnx','vocoder.onnx','conditioning.json'];
  if(manifest.precision!=='float32'||names.length!==Object.keys(manifest.files??{}).length||names.some(name=>!manifest.files[name]))throw new Error('Invalid approved model manifest.');
  const verify=async(folder)=>{
    for(const name of names){
      const hash=createHash('sha256');let bytes=0;
      for await(const chunk of createReadStream(join(folder,name))){bytes+=chunk.length;hash.update(chunk);}
      if(bytes!==manifest.files[name].bytes||hash.digest('hex')!==manifest.files[name].sha256)throw new Error('Approved model asset mismatch: '+name);
    }
  };
  await verify(source);
  const preview={revision:'local-'+APPROVED_MADHAN_MANIFEST,baseUrl:'/madhan-preview/'+APPROVED_MADHAN_MANIFEST+'/',manifest:{sha256:APPROVED_MADHAN_MANIFEST,bytes:manifestBytes.length}};
  madhanSource(preview);const configuration=JSON.stringify(preview,null,2)+'\n';let exists=false;
  try{if(await readFile(config,'utf8')!==configuration)throw new Error('Preview configuration already exists and differs; refusing to overwrite.');exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  const destination=resolve(values.destination),target=join(destination,APPROVED_MADHAN_MANIFEST);
  let targetExists=false;
  try{const entries=await readdir(target);if(entries.length!==names.length+1||entries.some(name=>name!=='manifest.json'&&!names.includes(name)))throw new Error('Unexpected files in preview directory.');await verify(target);if(!(await readFile(join(target,'manifest.json'))).equals(manifestBytes))throw new Error('Preview manifest differs.');targetExists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!targetExists){
    await mkdir(destination,{recursive:true});const temporary=await mkdtemp(join(destination,'.staging-'));
    try{
      for(const name of [...names,'manifest.json'])await copyFile(join(source,name),join(temporary,name),constants.COPYFILE_FICLONE);
      await verify(temporary);await rename(temporary,target);
    }finally{await rm(temporary,{recursive:true,force:true});}
  }
  if(!exists){await mkdir(dirname(config),{recursive:true});await writeFile(config,configuration,{flag:'wx'});}
  console.log('Approved Madhan-6 preview staged at '+preview.baseUrl);
  console.log('Run npm run dev or npm run build:vercel to build the selected worker. No model was uploaded.');
}

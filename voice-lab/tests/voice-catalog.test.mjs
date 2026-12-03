import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createVoiceScanner,writeVoiceCatalog} from '../scripts/voice-catalog.mjs';
import {voiceWorker} from '../lib/voice-catalog.ts';

async function root(t){const directory=await mkdtemp(join(tmpdir(),'kural-voices-'));t.after(()=>rm(directory,{recursive:true,force:true}));return directory;}
async function voice(directory,folder,overrides={}){
  const path=join(directory,folder);await mkdir(path,{recursive:true});
  const meta={engine:'kitten-tts-2',name:'A New Voice',sampleRate:24000,styleRows:2,vocab:{a:1,' ':2},model:'custom.onnx',...overrides};
  await Promise.all([
    writeFile(join(path,'meta.json'),JSON.stringify(meta)),writeFile(join(path,'custom.onnx'),'discovery fixture; model validity is checked by ORT'),
    writeFile(join(path,'style.bin'),new Uint8Array(2*256*4)),writeFile(join(path,'lexicon.json'),JSON.stringify({gold:{},silver:{},cmu:{}})),
  ]);
  return path;
}

test('new folders, duplicate labels, removal and metadata edits are discovered without a registry edit',async t=>{
  const directory=await root(t),scan=createVoiceScanner();
  assert.deepEqual((await scan(directory,[])).voices,[]);
  await voice(directory,'my_voice');await voice(directory,'second-voice');
  let catalog=await scan(directory,[]);
  assert.equal(catalog.voices.length,2);assert.equal(catalog.issues.length,0);
  assert.deepEqual(new Set(catalog.voices.map(v=>v.id)),new Set(['local:my_voice','local:second-voice']));
  assert.equal(new Set(catalog.voices.map(v=>v.name)).size,1);
  await voice(directory,'my_voice',{displayName:'Renamed Voice'});
  await rm(join(directory,'second-voice'),{recursive:true});
  catalog=await scan(directory,[]);
  assert.equal(catalog.voices.length,1);assert.equal(catalog.voices[0].name,'Renamed Voice');
  assert.match(voiceWorker(catalog.voices[0]),/onnx-voice\.worker\.js\?folder=my_voice&name=Renamed\+Voice&revision=/);
});

test('existing packages infer their ONNX filename from metadata, without a Jack default',async t=>{
  const directory=await root(t);
  await voice(directory,'legacy',{engine:undefined,model:undefined,files:{'custom.onnx':'old-export-hash'}});
  const catalog=await createVoiceScanner()(directory,[]);
  assert.equal(catalog.voices.length,1);assert.equal(catalog.issues.length,0);
});

test('incomplete, incompatible and unsafe packages are isolated from healthy voices',async t=>{
  const directory=await root(t);
  await voice(directory,'healthy');
  await voice(directory,'wrong-engine',{engine:'other-tts'});
  await voice(directory,'wrong-rate',{sampleRate:22050});
  await voice(directory,'traversal',{model:'../healthy/custom.onnx'});
  await voice(directory,'bad-style',{styleRows:3});
  const missing=await voice(directory,'missing');await rm(join(missing,'style.bin'));
  const dictionary=await voice(directory,'bad-dictionary');await writeFile(join(dictionary,'lexicon.json'),'{}');
  const bare=join(directory,'bare');await mkdir(bare);await writeFile(join(bare,'model.onnx'),'model');
  await symlink(join(directory,'healthy'),join(directory,'linked'));
  const catalog=await createVoiceScanner()(directory,[]);
  assert.deepEqual(catalog.voices.map(v=>v.id),['local:healthy']);
  assert.equal(catalog.issues.length,7);
  assert.match(catalog.issues.find(i=>i.folder==='bare').error,/meta.json/);
});

test('replacing model or styles invalidates browser cache even when exported file hashes are unchanged',async t=>{
  const directory=await root(t),scan=createVoiceScanner();
  const folder=await voice(directory,'updated');
  const original=await scan(directory,[]);
  assert.equal(await writeVoiceCatalog(original,directory),true);
  assert.equal(await writeVoiceCatalog(await scan(directory,[]),directory),false);
  await writeFile(join(folder,'custom.onnx'),'new model bytes');
  const updated=await scan(directory,[]);
  assert.notEqual(updated.voices[0].revision,original.voices[0].revision);
  const styles=new Uint8Array(2*256*4);styles[0]=1;await writeFile(join(folder,'style.bin'),styles);
  const styled=await scan(directory,[]);
  assert.notEqual(styled.voices[0].revision,updated.voices[0].revision);
  await writeVoiceCatalog(styled,directory);
  assert.deepEqual(JSON.parse(await readFile(join(directory,'voices.json'),'utf8')),styled);
});

test('engine routing uses capabilities and preserves native, GPU and Qwen paths',()=>{
  assert.equal(voiceWorker({engine:'kitten-tts-0.8',name:'Any label'},{native:true}),'/engine/native.worker.js');
  assert.equal(voiceWorker({engine:'kitten-tts-0.8',name:'Any label'},{gpu:true}),'/engine/webgpu.worker.js');
  assert.equal(voiceWorker({engine:'qwen',name:'Any label'}),'/engine/qwen-browser.worker.js');
});

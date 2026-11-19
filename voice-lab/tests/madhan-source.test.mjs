import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('Madhan defaults to the approved hosted pin and accepts only the approved local preview',async()=>{
  const {madhanSource,APPROVED_MADHAN_MANIFEST}=await import('../lib/madhan-source.mjs');
  const original=madhanSource();assert.equal(original.revision,'c8ab800104d4c27297ebe4f2eabe922c3a9dd42c');
  assert.equal(original.baseUrl,`https://huggingface.co/Dijo-404/madhan-6-browser/resolve/${original.revision}/`);
  assert.deepEqual(original.manifest,{bytes:2547,sha256:APPROVED_MADHAN_MANIFEST});
  const preview={revision:'local-'+APPROVED_MADHAN_MANIFEST,baseUrl:'/madhan-preview/'+APPROVED_MADHAN_MANIFEST+'/',manifest:{sha256:APPROVED_MADHAN_MANIFEST,bytes:100}};
  assert.deepEqual(madhanSource(preview),{model:original.model,...preview});
  for(const changed of [{baseUrl:'https://other.invalid/'},{revision:'main'},{manifest:{sha256:'0'.repeat(64),bytes:100}},{manifest:{sha256:APPROVED_MADHAN_MANIFEST,bytes:0}}])assert.throws(()=>madhanSource({...preview,...changed}),/preview/i);
});

test('preview staging rejects unapproved model bytes before writing a public model or configuration',async()=>{
  const root=await mkdtemp(join(tmpdir(),'madhan-preview-'));
  try{
    const source=join(root,'source');await import('node:fs/promises').then(fs=>fs.mkdir(source));
    await writeFile(join(source,'manifest.json'),JSON.stringify({architecture:'Pocket',precision:'float32',files:{}}));
    const result=spawnSync(process.execPath,['scripts/stage-madhan.mjs','--source',source,'--destination',join(root,'public'),'--config',join(root,'preview.json')],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/approved|manifest/i);
    await assert.rejects(access(join(root,'public')));await assert.rejects(access(join(root,'preview.json')));
  }finally{await rm(root,{recursive:true,force:true});}
});

// Check the extracted native benchmark inputs against the browser-compiled pipeline.
import { chromium } from '@playwright/test';
import { parseArgs } from 'node:util';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { buildNativePipeline } from './native-pipeline.mjs';

const { values } = parseArgs({ options: {
  output: {type:'string',default:'outputs/benchmarks/native-parity'},
  golden: {type:'string'},
  archive: {type:'string',default:'../.cache/repo-review/models/models--KittenML--kitten-tts-nano-0.8/snapshots/7a1db645b1f3ab9420761d87428e042b9cec3f26/voices.npz'},
} });
const directory=resolve(values.output);await mkdir(directory,{recursive:true});
const manifest=await buildNativePipeline(directory);
const native=await import(pathToFileURL(manifest.nodeFile));
const archive=await readFile(resolve(values.archive));
native.initializeVoices(archive.buffer.slice(archive.byteOffset,archive.byteOffset+archive.byteLength));
const sentences=[
  'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.',
  "Hello, how are you? I'm glad you're here!",
  'At 9:30 a.m., the train arrived. Please check platform 4 before boarding; your ticket costs $12.50.',
];
const hash=data=>createHash('sha256').update(data).digest('hex');
const rows=[];
for(const sentence of sentences)for(const voice of native.voiceNames){
  const plan=native.planText(sentence,'enhanced');
  for(const phrase of plan.phrases){
    const prepared=await native.prepareInputs(phrase.text,voice,1),feeds={};
    for(const [name,tensor] of Object.entries(prepared.feeds)){
      feeds[name]={type:tensor.type,dims:tensor.dims,sha256:hash(Buffer.from(tensor.data.buffer,tensor.data.byteOffset,tensor.data.byteLength))};tensor.dispose();
    }
    rows.push({sentence,voice,phrase,phones:prepared.phones,tokens:prepared.tokens,feeds});
  }
}
// A shared synthetic PCM fixture exercises onset/tail handling, pauses and fades.
const fixture=new Float32Array(24000);
for(let i=3000;i<19000;i++)fixture[i]=.2*Math.sin(i*.057);
const boundaries=['continuation','clause','sentence','question','hesitation','paragraph','end'];
const shaping=[];
for(const boundary of boundaries)for(const final of [false,true]){
  const pcm=native.shapePhrase(fixture,boundary,1,final);
  shaping.push({boundary,final,length:pcm.length,sha256:hash(Buffer.from(pcm.buffer,pcm.byteOffset,pcm.byteLength))});
}
const browser=await chromium.launch();
try{
  const page=await browser.newPage();
  const origin='http://localhost:4350';
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)throw new Error('Unexpected external request: '+url.origin);
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Native input parity</title>'});
    if(url.pathname==='/pipeline.mjs')return route.fulfill({contentType:'text/javascript',body:await readFile(manifest.browserFile)});
    if(url.pathname==='/voices.npz')return route.fulfill({contentType:'application/octet-stream',body:archive});
    if(url.pathname==='/fixture.f32')return route.fulfill({contentType:'application/octet-stream',body:Buffer.from(fixture.buffer)});
    return route.abort();
  });
  await page.goto(origin);
  const actual=await page.evaluate(async({sentences,boundaries})=>{
    const pipeline=await import('/pipeline.mjs');
    pipeline.initializeVoices(await(await fetch('/voices.npz')).arrayBuffer());
    const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('');
    const rows=[];
    for(const sentence of sentences)for(const voice of pipeline.voiceNames){
      const plan=pipeline.planText(sentence,'enhanced');
      for(const phrase of plan.phrases){
        const prepared=await pipeline.prepareInputs(phrase.text,voice,1),feeds={};
        for(const[name,tensor]of Object.entries(prepared.feeds)){
          feeds[name]={type:tensor.type,dims:tensor.dims,sha256:await hash(new Uint8Array(tensor.data.buffer,tensor.data.byteOffset,tensor.data.byteLength))};tensor.dispose();
        }
        rows.push({sentence,voice,phrase,phones:prepared.phones,tokens:prepared.tokens,feeds});
      }
    }
    const fixture=new Float32Array(await(await fetch('/fixture.f32')).arrayBuffer()),shaping=[];
    for(const boundary of boundaries)for(const final of [false,true]){
      const pcm=pipeline.shapePhrase(fixture,boundary,1,final);
      shaping.push({boundary,final,length:pcm.length,sha256:await hash(new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.byteLength))});
    }
    return {rows,shaping};
  },{sentences,boundaries});
  const inputsMatch=JSON.stringify(rows)===JSON.stringify(actual.rows);
  const shapingMatches=JSON.stringify(shaping)===JSON.stringify(actual.shaping);
  const golden=values.golden?JSON.parse(await readFile(resolve(values.golden),'utf8')):null;
  const goldenMatch=golden?JSON.stringify(rows)===JSON.stringify(golden.rows)&&JSON.stringify(shaping)===JSON.stringify(golden.shaping):null;
  const result={checkedAt:new Date().toISOString(),status:inputsMatch&&shapingMatches&&goldenMatch!==false?'passed':'failed',goldenMatch,browser:await browser.version(),node:process.version,
    pipeline:manifest,archiveSha256:hash(archive),sentences,voices:native.voiceNames,
    inputCases:rows.length,tensorComparisons:rows.reduce((n,r)=>n+Object.keys(r.feeds).length,0),inputsMatch,
    shapingCases:shaping.length,shapingMatches,rows,shaping};
  if(!inputsMatch)result.browserRows=actual.rows;
  if(!shapingMatches)result.browserShaping=actual.shaping;
  await writeFile(resolve(directory,'parity.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({status:result.status,inputCases:result.inputCases,tensorComparisons:result.tensorComparisons,inputsMatch,shapingCases:shaping.length,shapingMatches}));
  if(result.status!=='passed')throw new Error('Browser/native pipeline parity failed');
}finally{await browser.close();}

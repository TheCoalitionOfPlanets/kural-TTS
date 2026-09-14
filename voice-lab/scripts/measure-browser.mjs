// Uses the real worker and model; no inference mocks or public comparison UI.
import { chromium } from '@playwright/test';
import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { wav } from '../lib/audio.ts';
import { median } from './statistics.mjs';

const {values}=parseArgs({options:{url:{type:'string',default:'http://localhost:3000'},before:{type:'string'},output:{type:'string',default:'test-results/performance'},repeats:{type:'string',default:'3'}}});
const repeats=Number(values.repeats);
if(!Number.isInteger(repeats)||repeats<1||repeats>10)throw new Error('Use 1 to 10 repetitions.');
const output=resolve(values.output);await mkdir(output,{recursive:true});
const cases=[
  {id:'story',text:'When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?'},
  {id:'dialogue',text:'"Are you ready?" I can\'t wait to hear what you think.\n\nThe beautiful little wooden music box reminded her of the quiet summer evenings spent listening to stories beside her grandmother.'},
];
const sources=values.before?{before:values.before,after:'/engine/tts.worker.js'}:{after:'/engine/tts.worker.js'};
const browser=await chromium.launch();
try{
  const context=await browser.newContext();const page=await context.newPage();
  // A blank same-origin harness avoids loading an unrelated UI worker alongside the measured workers.
  await page.route('**/__speech_measure',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Speech measurement</title>'}));
  await page.goto(values.url+'/__speech_measure');
  const engine={},trials=[];
  // Only one model is resident at a time: two sessions can induce paging on laptops.
  for(const [name,path] of Object.entries(sources)){
    console.log('Loading',name);
    engine[name]=await page.evaluate(async path=>{
      const worker=new Worker(path,{type:'module'});window.engine=worker;
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Model initialization timed out.')),240000);
        worker.onerror=e=>{clearTimeout(timer);reject(new Error(e.message));};
        worker.onmessage=({data})=>{if(data.type==='ready'){clearTimeout(timer);resolve(data.info);}if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));}};
        worker.postMessage({type:'load'});
      });
    },path);
    console.log('Ready',name,JSON.stringify(engine[name]));
    await context.setOffline(true);
  for(const sample of cases){
    for(let repeat=0;repeat<repeats;repeat++){
        const result=await page.evaluate(async sample=>{
          const worker=window.engine;const started=performance.now();let firstMs=null,availableUntil=0,queueGapMs=0;const chunks=[];
          return await new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(new Error('Synthesis timed out.')),120000);
            worker.onmessage=({data})=>{
              if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));}
              if(data.type==='chunk'){
                const now=performance.now()-started;firstMs??=now;
                if(chunks.length)queueGapMs+=Math.max(0,now-availableUntil);
                availableUntil=Math.max(now,availableUntil)+data.chunk.length/24;
                chunks.push({readyMs:now,durationSeconds:data.chunk.length/24000});
              }
              if(data.type==='complete'){
                clearTimeout(timer);const totalMs=performance.now()-started;
                resolve({firstMs,totalMs,durationSeconds:data.pcm.length/24000,queueGapMs,chunks,pcm:Array.from(data.pcm)});
              }
            };
            worker.postMessage({type:'generate',job:crypto.randomUUID(),text:sample.text,voice:'Bella',speed:1});
          });
        },sample);
        const pcm=Float32Array.from(result.pcm);delete result.pcm;
        if(!pcm.length||pcm.some(x=>!Number.isFinite(x)))throw new Error('Invalid audio.');
        if(repeat===0)await writeFile(resolve(output,sample.id+'-'+name+'.wav'),new Uint8Array(wav(pcm)));
        trials.push({case:sample.id,mode:name,repeat:repeat+1,...result});
        console.log(sample.id,name,repeat+1,JSON.stringify({firstMs:Math.round(result.firstMs),totalMs:Math.round(result.totalMs),queueGapMs:Math.round(result.queueGapMs)}));
    }
  }
    await page.evaluate(()=>{window.engine.terminate();window.engine=null;});
    await context.setOffline(false);
    await page.goto(values.url+'/__speech_measure');
  }
  const summary=cases.flatMap(sample=>Object.keys(sources).map(mode=>{
    const rows=trials.filter(t=>t.case===sample.id&&t.mode===mode);
    return {case:sample.id,mode,firstMs:median(rows.map(t=>t.firstMs)),totalMs:median(rows.map(t=>t.totalMs)),durationSeconds:median(rows.map(t=>t.durationSeconds)),maxQueueGapMs:Math.max(...rows.map(t=>t.queueGapMs))};
  }));
  await writeFile(resolve(output,'timings.json'),JSON.stringify({date:new Date().toISOString(),engine,userAgent:await page.evaluate(()=>navigator.userAgent),voice:'Bella',speed:1,repeats,offlineSynthesis:true,measurement:'Warmed browser worker, first PCM ready and total synthesis; excludes loading, Web Audio/device latency, and WAV encoding. Pause length affects duration, so RTF is not used as evidence of faster compute. One model resident at a time, before then after groups; susceptible to order and system-load effects. No MOS or preference claim.',cases,summary,trials},null,2));
  console.log(JSON.stringify(summary,null,2));
}finally{await browser.close();}

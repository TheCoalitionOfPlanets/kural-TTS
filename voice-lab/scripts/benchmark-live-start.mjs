import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
const {values}=parseArgs({options:{url:{type:'string',default:'http://localhost:3010'},backend:{type:'string',default:'http://127.0.0.1:4321'},repeats:{type:'string',default:'3'},output:{type:'string',default:'outputs/benchmarks/live-first-word'}}});
const repeats=Number(values.repeats);assert.ok(Number.isInteger(repeats)&&repeats>0&&repeats<=10);
const browser=await chromium.launch({headless:true});
const results=[];let info;
try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
    const audit={click:0,word:0,request:0,chunk:0,start:0,signal:0,text:'',visible:'',engine:null};window.liveStartAudit=audit;
    document.addEventListener('click',event=>{if(event.target.closest('button')?.textContent.trim()==='Live Streaming')Object.assign(audit,{click:performance.now(),word:0,request:0,chunk:0,start:0,signal:0,text:'',visible:''});},true);
    const value=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
    Object.defineProperty(HTMLTextAreaElement.prototype,'value',{...value,set(next){value.set.call(this,next);if(next==='Welcome!')audit.word=performance.now();}});
    const OriginalWorker=Worker;
    window.Worker=class extends OriginalWorker{
      constructor(...args){super(...args);this.addEventListener('message',({data})=>{if(data.type==='ready')audit.engine=data.info;if(data.type==='chunk'&&!audit.chunk)audit.chunk=performance.now();});}
      postMessage(message,...args){if(message.type==='generate'&&!audit.request){audit.request=performance.now();audit.text=message.text;audit.visible=document.querySelector('textarea').value;}return super.postMessage(message,...args);}
    };
    const createSource=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(){const source=createSource.call(this),start=source.start.bind(source);source.start=(at=0,...args)=>{
      if(!audit.start){audit.start=performance.now()+Math.max(0,at-this.currentTime)*1000;const index=source.buffer.getChannelData(0).findIndex(sample=>Math.abs(sample)>.001);audit.signal=audit.start+Math.max(0,index)/source.buffer.sampleRate*1000;}start(at,...args);
    };return source;};
  });
  await page.goto(values.url);
  const button=page.getByRole('button',{name:'Live Streaming',exact:true});await button.waitFor();
  await page.waitForFunction(()=>window.liveStartAudit.engine?.warmed);
  info=await page.evaluate(()=>window.liveStartAudit.engine);assert.equal(info.provider,'Native CPU');
  const voices=await page.getByLabel('Voice:',{exact:true}).locator('option').evaluateAll(options=>options.map(option=>option.value));assert.equal(voices.length,8);
  for(let repeat=0;repeat<repeats;repeat++)for(let i=0;i<voices.length;i++){
    const voice=voices[(i+repeat*3)%voices.length];
    // A cancelled native call keeps its CPU slot until inference returns.
    const deadline=Date.now()+15000;
    while(true){const health=await(await fetch(new URL('/health',values.backend))).json();if(health.queue.active===0&&health.queue.pending===0)break;if(Date.now()>deadline)throw Error('Native queue did not drain');await new Promise(resolve=>setTimeout(resolve,50));}
    await page.getByLabel('Voice:',{exact:true}).selectOption(voice);await button.click();
    await page.waitForFunction(()=>window.liveStartAudit.start>0,{},{timeout:15000});
    const audit=await page.evaluate(()=>window.liveStartAudit);assert.equal(audit.text,'Welcome!');assert.equal(audit.visible,'Welcome!');
    const result={voice,repeat:repeat+1,firstWordToRequestMs:audit.request-audit.word,clickToFirstPcmMs:audit.chunk-audit.click,clickToScheduledAudioMs:audit.start-audit.click,clickToFirstSignalMs:audit.signal-audit.click};results.push(result);console.log(JSON.stringify(result));
    await page.getByRole('button',{name:'Stop streaming',exact:true}).click();
  }
}finally{
  await browser.close();await mkdir(resolve(values.output),{recursive:true});
  await writeFile(resolve(values.output,'results.json'),JSON.stringify({at:new Date().toISOString(),url:values.url,info,openingWord:'Welcome!',speed:1.2,repeats,notes:'Fresh first-word synthesis in a warmed native service. Scheduled audio/signal timings exclude physical output-device latency. Full-stream continuity is checked separately.',results},null,2));
}
assert.equal(results.length,repeats*8);

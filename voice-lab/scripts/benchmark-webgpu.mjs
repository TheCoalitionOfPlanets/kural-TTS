// Local, paired CPU/WebGPU measurements using the actual compiled speech workers.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import os from 'node:os';

const {values}=parseArgs({options:{output:{type:'string',default:'../benchmark-results/webgpu-20260909'},repeats:{type:'string',default:'5'},smoke:{type:'boolean'},profile:{type:'boolean'},checks:{type:'boolean'},'model-dir':{type:'string'},channel:{type:'string',default:'chrome'}}});
const output=resolve(values.output),repeats=Number(values.repeats);
if(!Number.isInteger(repeats)||repeats<1||repeats>20)throw new Error('Choose 1 to 20 repeats.');
await mkdir(output,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=resolve('public');
const fixture=resolve(values['model-dir']??'../.cache/repo-review/models/models--KittenML--kitten-tts-nano-0.8/snapshots/7a1db645b1f3ab9420761d87428e042b9cec3f26');
const expected={'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e','voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f'};
const fixtures={};for(const [name,hash] of Object.entries(expected)){const bytes=await readFile(resolve(fixture,name));if(sha(bytes)!==hash)throw new Error('Fixture hash mismatch: '+name);fixtures[name]=bytes;}
const report={startedAt:new Date().toISOString(),status:'running',mode:values.checks?'checks':values.smoke?'smoke':'paired-benchmark',repeats,profile:!!values.profile,speed:1.2,
  environment:{cpu:os.cpus()[0].model,logicalProcessors:os.cpus().length,totalMemoryBytes:os.totalmem(),os:os.release(),node:process.version},
  modelFiles:Object.entries(fixtures).map(([name,bytes])=>({name,sha256:sha(bytes),bytes:bytes.length})),
  workers:{},engines:{},warmups:[],trials:[],checks:[],console:[],
  methodology:{firstMs:'postMessage to first shaped PCM received; not audible onset',totalMs:'postMessage to complete PCM received, including CPU/GPU readback and shaping',order:'Seeded voice shuffle per round; adjacent CPU/GPU pairs alternate order',concurrency:'Two resident sessions, exactly one inference request at a time',startup:'Fresh browser context; local hash-verified model responses; includes compilation and built-in warmup, excludes internet download latency',excluded:['Model startup','Per-voice warmups','Playback','WAV encoding','Validation and audio capture after completion'],precision:'Original FP32 model; no quantization or retraining',fallback:'Whole-session CPU fallback disabled for GPU measurements; unsupported operators may still use WASM. Failures remain failures.',limitations:['One device','Other system activity not controlled','No perceptual speech-quality score','No GPU memory measurement']}};
for(const name of ['tts','webgpu'])report.workers[name]=sha(await readFile(resolve(root,'engine',name+'.worker.js')));
const checkpoint=()=>writeFile(resolve(output,'benchmark.json'),JSON.stringify(report,null,2)+'\n');
await checkpoint();
const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cache-Control':'no-store'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname==='/'){res.writeHead(200,{...headers,'Content-Type':'text/html'});res.end('<!doctype html><title>Local TTS benchmark</title>');return;}
    const file=resolve(root,'.'+decodeURIComponent(pathname));
    if(relative(root,file).startsWith('..')||!['/engine/','/ort/'].some(prefix=>pathname.startsWith(prefix))){res.writeHead(404);res.end();return;}
    const bytes=await readFile(file);res.writeHead(200,{...headers,'Content-Type':extname(file)==='.wasm'?'application/wasm':'text/javascript'});res.end(bytes);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({channel:values.channel,headless:true});report.environment.browser=browser.version();
  const context=await browser.newContext();
  for(const [name,bytes] of Object.entries(fixtures))await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+name,route=>route.fulfill({body:bytes,contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'}}));
  const page=await context.newPage();page.on('console',msg=>{if(report.console.length<300)report.console.push({type:msg.type(),text:msg.text()});});page.on('pageerror',e=>report.console.push({type:'pageerror',text:e.message}));
  await page.goto('http://127.0.0.1:'+server.address().port);
  report.environment.browserPage=await page.evaluate(()=>({userAgent:navigator.userAgent,isolated:crossOriginIsolated,hardwareConcurrency:navigator.hardwareConcurrency}));
  async function load(provider,options={}){
    report.active={stage:'load',provider,options};await checkpoint();
    const result=await page.evaluate(async({provider,options,profile})=>{
      window.ttsWorkers??={};window.ttsWorkers[provider]?.terminate();
      let url='/engine/'+(provider==='cpu'?'tts':'webgpu')+'.worker.js';
      let blob;
      const prelude=[];
      if(options.noGpu)prelude.push('Object.defineProperty(navigator,"gpu",{value:undefined});');
      if(options.failDevice)prelude.push('GPUAdapter.prototype.requestDevice=async function(){throw new Error("Simulated GPU device creation failure");};');
      if(options.loseDevice)prelude.push('let lastDevice; const request=GPUAdapter.prototype.requestDevice;GPUAdapter.prototype.requestDevice=async function(...args){lastDevice=await request.apply(this,args);return lastDevice;};self.addEventListener("message",event=>{if(event.data.type==="lose-device")lastDevice.destroy();});');
      if(profile)prelude.push('const audit={submissions:0,dispatches:0};const submit=GPUQueue.prototype.submit;GPUQueue.prototype.submit=function(...args){audit.submissions++;return submit.apply(this,args);};for(const name of ["dispatchWorkgroups","dispatchWorkgroupsIndirect"]){const fn=GPUComputePassEncoder.prototype[name];GPUComputePassEncoder.prototype[name]=function(...args){audit.dispatches++;return fn.apply(this,args);};}const send=self.postMessage.bind(self);self.postMessage=function(message,...args){if(message.type==="ready"||message.type==="complete")message.gpuAudit={...audit};return send(message,...args);};');
      if(prelude.length){blob=URL.createObjectURL(new Blob([prelude.join('\n')+'\nimport '+JSON.stringify(location.origin+url)+';'],{type:'text/javascript'}));url=blob;}
      const worker=new Worker(url,{type:'module'});window.ttsWorkers[provider]=worker;
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{worker.terminate();reject(new Error('Load timeout: '+provider));},240000);
        worker.onerror=e=>{clearTimeout(timer);reject(new Error(e.message));};
        worker.onmessage=({data})=>{if(data.type==='ready'){clearTimeout(timer);if(blob)URL.revokeObjectURL(blob);resolve({...data.info,gpuAudit:data.gpuAudit});}if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));}};
        worker.postMessage({type:'load',threads:1,allowFallback:options.allowFallback??false});
      });
    },{provider,options,profile:!!values.profile});
    report.engines[provider]=result;delete report.active;await checkpoint();console.log('Ready',provider,JSON.stringify(result));return result;
  }
  async function measure(provider,voice,text,capture=false){
    return page.evaluate(async({provider,voice,text,capture})=>{
      const worker=window.ttsWorkers[provider],job=crypto.randomUUID();
      return await new Promise((resolve,reject)=>{
        let started,firstMs=null;const chunks=[],backendChanges=[];
        const timer=setTimeout(()=>{worker.terminate();reject(new Error('Inference timeout: '+provider+' '+voice));},180000);
        worker.onerror=e=>{clearTimeout(timer);reject(new Error(e.message));};
        worker.onmessage=({data})=>{
          if(data.type==='backend'){backendChanges.push(data.info);return;}if(data.job!==job)return;
          if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));return;}
          if(data.type==='chunk'){firstMs??=performance.now()-started;chunks.push(data.chunk.length);}
          if(data.type==='complete'){
            const totalMs=performance.now()-started;clearTimeout(timer);const pcm=data.pcm;
            let energy=0,peak=0,nonFinite=0;for(const sample of pcm){if(!Number.isFinite(sample))nonFinite++;energy+=sample*sample;peak=Math.max(peak,Math.abs(sample));}
            let audioBase64;if(capture){const bytes=new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.byteLength);const parts=[];for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));audioBase64=btoa(parts.join(''));}
            resolve({provider,voice,firstMs,totalMs,actualProvider:data.provider,backendChanges,chunkCount:chunks.length,samples:pcm.length,durationSeconds:pcm.length/24000,rtf:totalMs/(pcm.length/24),peak,rms:Math.sqrt(energy/pcm.length),nonFinite,valid:pcm.length>0&&nonFinite===0&&peak>=.001,timings:data.timings,gpuAudit:data.gpuAudit,audioBase64});
          }
        };started=performance.now();worker.postMessage({type:'generate',job,voice,text,speed:1.2,measure:true});
      });
    },{provider,voice,text,capture});
  }
  if(values.checks){
    const info=await load('gpu',{noGpu:true,allowFallback:true});
    const sample=await measure('gpu','Jasper','Hello. This is the CPU fallback.');
    report.checks.push({name:'WebGPU unavailable falls back and generates real audio',passed:info.provider==='WebAssembly CPU'&&!!info.fallbackReason&&sample.valid,info,sample});
    try{await load('gpu',{noGpu:true,allowFallback:false});report.checks.push({name:'Strict GPU mode rejects missing GPU',passed:false});}catch(error){report.checks.push({name:'Strict GPU mode rejects missing GPU',passed:error.message.includes('WebGPU is unavailable'),error:error.message});}
    const failedDevice=await load('gpu',{failDevice:true,allowFallback:true});
    const failedSample=await measure('gpu','Jasper','The fallback is ready.');
    report.checks.push({name:'GPU device creation failure falls back',passed:failedDevice.provider==='WebAssembly CPU'&&failedSample.valid,info:failedDevice,sample:failedSample});
    await load('gpu',{loseDevice:true,allowFallback:true});
    await page.evaluate(()=>window.ttsWorkers.gpu.postMessage({type:'lose-device'}));
    const recovered=await measure('gpu','Jasper','The GPU device was lost. Speech can continue.');
    report.checks.push({name:'GPU device loss recovers on CPU',passed:recovered.actualProvider==='WebAssembly CPU'&&recovered.valid&&recovered.backendChanges.length===1,sample:recovered});
  }else{
    // Fail early when the pinned model cannot run. Never relabel fallback as GPU.
    await load('gpu');
    if(report.engines.gpu.provider!=='WebGPU + WebAssembly')throw new Error('GPU session selected CPU fallback.');
    await load('cpu');await context.setOffline(true);
    const standard='The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.';
    const cases=values.smoke?[{name:'smoke',text:'Hello there. Your voice is ready.',voices:['Jasper'],repeats:1}]:[
      {name:'sentence',text:standard,voices:['Bella','Jasper','Luna','Bruno','Rosie','Hugo','Kiki','Leo'],repeats},
      {name:'short',text:'Hello, how are you?',voices:['Jasper'],repeats:3},
      {name:'paragraph',text:'When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?',voices:['Jasper'],repeats:3},
    ];report.cases=cases;
    let state=20260909;const shuffle=items=>[...items].map(item=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return{item,key:state};}).sort((a,b)=>a.key-b.key).map(x=>x.item);
    for(const scenario of cases){
      for(const voice of scenario.voices)for(const provider of ['cpu','gpu']){
        report.active={stage:'warmup',scenario:scenario.name,provider,voice};await checkpoint();
        const trial=await measure(provider,voice,scenario.text,true);
        trial.audioFile=scenario.name+'-'+voice+'-'+provider+'.f32';await writeFile(resolve(output,trial.audioFile),Buffer.from(trial.audioBase64,'base64'));delete trial.audioBase64;
        report.warmups.push({scenario:scenario.name,...trial});console.log('Warmup',scenario.name,voice,provider,Math.round(trial.totalMs));await checkpoint();if(!trial.valid)throw new Error('Audio validity failed.');
      }
      for(let round=1;round<=scenario.repeats;round++)for(const voice of shuffle(scenario.voices)){
        const order=(round+scenario.voices.indexOf(voice))%2?['cpu','gpu']:['gpu','cpu'];
        for(const provider of order){
          report.active={stage:'measured',scenario:scenario.name,round,provider,voice};await checkpoint();
          const trial=await measure(provider,voice,scenario.text);report.trials.push({scenario:scenario.name,round,...trial});
          console.log('Trial',scenario.name,round,voice,provider,Math.round(trial.totalMs));await checkpoint();
          if(!trial.valid||trial.backendChanges.length||provider==='gpu'&&trial.actualProvider!=='WebGPU + WebAssembly')throw new Error('Invalid audio or unexpected backend change.');
        }
      }
    }
  }
  delete report.active;report.status=report.checks.some(check=>!check.passed)?'failed':'complete';
  if(report.status==='failed')process.exitCode=1;
}catch(error){report.status='failed';report.error=error.stack??String(error);console.error(report.error);process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();await checkpoint();if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
console.log('Saved',resolve(output,'benchmark.json'));

// Measure the original or cached Madhan graph with fixed noise in a real browser.
import {chromium} from '@playwright/test';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,extname} from 'node:path';
import {parseArgs} from 'node:util';
import os from 'node:os';
import {wav} from '../lib/audio.ts';

const {values}=parseArgs({options:{'model-dir':{type:'string'},output:{type:'string'},provider:{type:'string',default:'wasm'},threads:{type:'string',default:'4'},repeats:{type:'string',default:'3'},cases:{type:'string',default:'short,long'},'limit-seconds':{type:'string',default:'60'},'cdp-url':{type:'string'},port:{type:'string',default:'0'},'application-worker':{type:'boolean'},'specialize-shapes':{type:'boolean'},'gpu-resident':{type:'boolean'},seed:{type:'string',default:'42'}}});
const threads=Number(values.threads),repeats=Number(values.repeats),limit=Number(values['limit-seconds'])*1000;
const seed=Number(values.seed);if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw new Error('Choose a uint32 noise seed.');
if(!values['model-dir']||!values.output||!['wasm','webgpu'].includes(values.provider)||!Number.isInteger(threads)||threads<1||threads>8||!Number.isInteger(repeats)||repeats<1||repeats>10||!Number.isFinite(limit)||limit<1000||limit>600000)throw new Error('Supply --model-dir, a new --output, wasm/webgpu, 1–8 threads, 1–10 repeats and a 1–600 second limit.');
if(values['application-worker']&&values.provider!=='webgpu')throw new Error('The application Madhan worker requires WebGPU.');
if(values['application-worker']&&values['specialize-shapes'])throw new Error('Shape specialization must be measured with the benchmark worker.');
if(values['gpu-resident']&&(values.provider!=='webgpu'||values['application-worker']))throw new Error('GPU residency is experimental and requires the WebGPU benchmark worker.');
const cases={short:'We finished the project together.',sentence:'Please check the microphone before we begin recording the final announcement today.',long:'After a long week of solving difficult problems and learning from every mistake, we finally sat together by the window, watched the evening rain settle over the city, and talked about the places we still wanted to visit, the people who had helped us along the way, and the small, ordinary moments that made all our hard work feel worthwhile.'};
const selected=values.cases.split(',');if(!selected.length||new Set(selected).size!==selected.length||selected.some(name=>!Object.hasOwn(cases,name)))throw new Error('Choose short,sentence,long cases without duplicates.');
const root=resolve(values['model-dir']),output=resolve(values.output),runtime=resolve('public/ort');
await mkdir(output,{recursive:false});
const manifest=JSON.parse(await readFile(resolve(root,'manifest.json'),'utf8'));
if(values['application-worker']&&manifest.gpuResident)throw new Error('GPU-resident application runtime was not selected; use the experimental benchmark worker.');
for(const [name,item] of Object.entries(manifest.files)){
  const path=resolve(root,name);if(relative(root,path).startsWith('..'))throw new Error('Unsafe model path.');
  const hash=createHash('sha256');let bytes=0;for await(const chunk of createReadStream(path)){hash.update(chunk);bytes+=chunk.length;}
  if(hash.digest('hex')!==item.sha256||bytes!==item.bytes)throw new Error('Model hash/size mismatch: '+name);
}
const bundle=await build({entryPoints:['scripts/madhan-benchmark.worker.ts'],bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
let workerBytes=bundle.outputFiles[0].contents;
if(values['application-worker']){
  const prelude=`const originalFetch=self.fetch.bind(self);self.fetch=(input,init)=>{const url=String(input);return originalFetch(url.startsWith('https://huggingface.co/Dijo-404/madhan-6-browser/resolve/')?new URL('/model/'+url.split('/').at(-1),self.location.origin):input,init);};let noiseSeed=${seed};self.addEventListener('message',event=>{if(event.data.type==='generate')noiseSeed=${seed};});Math.random=()=>{noiseSeed=(noiseSeed+0x6d2b79f5)>>>0;let n=noiseSeed;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return ((n^(n>>>14))>>>0)/4294967296;};\n`;
  workerBytes=Buffer.from(prelude+await readFile('public/engine/madhan.worker.js','utf8'));
}
const report={startedAt:new Date().toISOString(),status:'running',provider:values.provider,requestedThreads:threads,repeats,limitMs:limit,seed,speed:1,model:{path:root,manifest},environment:{harnessCpu:os.cpus()[0].model,harnessLogicalProcessors:os.cpus().length,harnessOs:os.release(),harnessMemoryBytes:os.totalmem(),remoteBrowser:!!values['cdp-url']},info:null,warmups:[],trials:[],errors:[],console:[],methodology:'Fixed text and deterministic initial noise; all 32 steps and original reference. Local verified assets. Initialization and one warmup per case excluded from warmed generation timing. Complete generation includes preparation, encoder, all steps, CPU/GPU readback, decoding and ISTFT; no playback or WAV writing. Timeouts remain failures. Numerical and waveform screens do not establish unchanged speaker identity.'};
const save=()=>writeFile(resolve(output,'benchmark.json'),JSON.stringify(report,null,2)+'\n');await save();
report.workerSha256=createHash('sha256').update(workerBytes).digest('hex');
report.applicationWorker=!!values['application-worker'];
report.specializeShapes=values['application-worker']?!!manifest.specializeShapes:!!values['specialize-shapes'];
report.maxRangeRetries=values['application-worker']?(manifest.maxRangeRetries??0):0;
report.noiseRecipe='mulberry32-box-muller-continuous-per-request-v2';
report.gpuResident=!!values['gpu-resident'];
if(values['application-worker'])report.methodology+=' Application worker receives locally verified model fixtures in place of its pinned download URLs. Test-only seeded randomness repeats per request; later phrase noise follows the application\'s continuous stream.';
const headers={'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cache-Control':'no-store'};
const server=createServer(async(req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(path==='/'){res.writeHead(200,{...headers,'Content-Type':'text/html'}).end('<!doctype html><title>Madhan benchmark</title>');return;}
    if(path==='/worker.js'){res.writeHead(200,{...headers,'Content-Type':'text/javascript'}).end(workerBytes);return;}
    const base=path.startsWith('/model/')?root:path.startsWith('/ort/')?runtime:null;
    if(!base){res.writeHead(404).end();return;}
    const name=path.slice(path.indexOf('/',1)+1),file=resolve(base,name);
    if(relative(base,file).startsWith('..')||(base===root&&name!=='manifest.json'&&!Object.hasOwn(manifest.files,name))){res.writeHead(404).end();return;}
    res.writeHead(200,{...headers,'Content-Type':extname(file)==='.wasm'?'application/wasm':extname(file)==='.mjs'?'text/javascript':'application/octet-stream'});
    const stream=createReadStream(file);stream.on('error',()=>res.destroy());stream.pipe(res);
  }catch{res.writeHead(404).end();}
});
await new Promise(done=>server.listen(Number(values.port),'127.0.0.1',done));let browser;
try{
  browser=values['cdp-url']?await chromium.connectOverCDP(values['cdp-url']):await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface']});
  report.environment.browser=browser.version();const page=await browser.newPage();
  const diagnostics=await browser.newBrowserCDPSession();
  const {gpu}=await diagnostics.send('SystemInfo.getInfo');
  report.environment.graphics={devices:gpu.devices,renderer:gpu.auxAttributes.glRenderer,features:gpu.featureStatus};
  await diagnostics.detach();
  page.on('console',message=>{if(report.console.length<50)report.console.push({type:message.type(),text:message.text().slice(0,2000)});});
  await page.goto('http://127.0.0.1:'+server.address().port);
  report.environment.runtime=await page.evaluate(()=>({platform:navigator.platform,userAgent:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency}));
  report.info=await page.evaluate(({provider,threads,specializeShapes,gpuResident})=>new Promise((done,reject)=>{
    const worker=new Worker('/worker.js',{type:'module'});window.madhanWorker=worker;
    const timer=setTimeout(()=>reject(new Error('Initialization exceeded 180 seconds.')),180000);
    worker.onerror=e=>{clearTimeout(timer);reject(new Error(e.message));};
    worker.onmessage=({data})=>{if(data.type==='ready'){clearTimeout(timer);done(data.info);}if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));}};
    worker.postMessage({type:'load',provider,threads,specializeShapes,gpuResident});
  }),{provider:values.provider,threads,specializeShapes:!!values['specialize-shapes'],gpuResident:!!values['gpu-resident']});await save();console.log('Ready',JSON.stringify(report.info));
  for(const name of selected){
    for(let trial=-1;trial<repeats;trial++){
      const result=await page.evaluate(({text,seed,limit})=>new Promise(resolve=>{
        const worker=window.madhanWorker,started=performance.now();let progress,firstChunkMs;
        const timer=setTimeout(()=>{worker.terminate();resolve({error:'Generation time limit exceeded.',totalMs:performance.now()-started,lastProgress:progress});},limit);
        worker.onerror=e=>{clearTimeout(timer);resolve({error:e.message,totalMs:performance.now()-started,lastProgress:progress});};
        worker.onmessage=({data})=>{
          if(data.type==='progress'){progress=data;return;}
          if(data.type==='chunk'){firstChunkMs??=performance.now()-started;return;}
          if(data.type==='error'){clearTimeout(timer);resolve({error:data.message,totalMs:performance.now()-started,lastProgress:progress});return;}
          if(data.type==='complete'){
            const totalMs=performance.now()-started;clearTimeout(timer);let peak=0,energy=0,nonFinite=0;
            for(const value of data.pcm){if(!Number.isFinite(value))nonFinite++;peak=Math.max(peak,Math.abs(value));energy+=value*value;}
            const bytes=new Uint8Array(data.pcm.buffer),parts=[];for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
            resolve({totalMs,firstChunkMs:data.firstChunkMs??firstChunkMs,phraseCount:data.phraseCount,workerMs:data.totalMs,frames:data.frames,noiseHash:data.noiseHash,encoderMs:data.encoderMs,compileMs:data.compileMs,stepMs:data.steps,decodeMs:data.decodeMs,rangeRetries:data.timings?.rangeRetries,samples:data.pcm.length,audioSeconds:data.pcm.length/24000,peak,rms:Math.sqrt(energy/data.pcm.length),nonFinite,pcmBase64:btoa(parts.join(''))});
          }
        };worker.postMessage({type:'generate',job:crypto.randomUUID(),voice:'Madhan',speed:1,measure:true,text,seed});
      }),{text:cases[name],seed,limit});
      const row={case:name,text:cases[name],trial,...result};
      if(row.pcmBase64){
        const bytes=Buffer.from(row.pcmBase64,'base64');delete row.pcmBase64;row.pcmSha256=createHash('sha256').update(bytes).digest('hex');
        row.valid=row.samples>0&&row.nonFinite===0&&row.peak>=.001&&row.peak<=1;
        (trial<0?report.warmups:report.trials).push(row);await save();
        if(trial===0){const pcm=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);await writeFile(resolve(output,name+'.f32'),bytes);await writeFile(resolve(output,name+'.wav'),new Uint8Array(wav(pcm,24000)));}
      }else{
        (trial<0?report.warmups:report.trials).push(row);await save();
      }
      console.log('Trial',JSON.stringify({...row,stepMs:undefined,text:undefined}));
      if(row.error)throw new Error(name+': '+row.error);
    }
  }
  if(values['application-worker']){
    const cancellation=await page.evaluate(text=>new Promise(resolve=>{
      const worker=window.madhanWorker,stale='cancel-probe',fresh='after-cancel';let staleOutputs=0;
      const timer=setTimeout(()=>resolve({passed:false,error:'Cancellation check timed out.'}),60000);
      worker.onmessage=({data})=>{
        if(data.job===stale&&['chunk','complete'].includes(data.type))staleOutputs++;
        if(data.type==='error'&&data.job===fresh){clearTimeout(timer);resolve({passed:false,error:data.message});}
        if(data.type==='complete'&&data.job===fresh){
          const valid=data.pcm.length>0&&Array.from(data.pcm).every(Number.isFinite);
          clearTimeout(timer);setTimeout(()=>resolve({passed:valid&&staleOutputs===0,staleOutputs,samples:data.pcm.length}),50);
        }
      };
      worker.postMessage({type:'generate',job:stale,text,voice:'Madhan',speed:1});
      setTimeout(()=>{worker.postMessage({type:'cancel',job:stale});worker.postMessage({type:'generate',job:fresh,text,voice:'Madhan',speed:1});},50);
    }),cases.short);
    report.checks={cancellation};await save();
    if(!cancellation.passed)throw new Error('Application cancellation/reuse check failed.');
  }
  report.status='complete';
}catch(error){report.status='failed';report.errors.push(error.message);console.error(error.message);}
finally{
  report.latencyGate={scope:selected,targetMs:40000,maximumMs:60000,passed:report.status==='complete'&&report.trials.length===selected.length*repeats&&report.trials.every(row=>row.valid&&row.totalMs<=60000),quality:'Human listening required.'};
  await save();await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done));
}
if(!report.latencyGate.passed)process.exitCode=2;

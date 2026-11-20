import {test,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {ask,mockAnswer,waitForRecording,waitForVoice} from './helpers';

test.use({channel:'chrome',launchOptions:{args:['--enable-unsafe-webgpu','--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface','--autoplay-policy=no-user-gesture-required']}});

test.beforeEach(async({page})=>{
  // These checks exercise the legacy F5 fallback, even on a Qwen-configured server.
  await page.route('**/api/clone**',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/api/madhan',route=>route.fulfill({json:{mode:'browser'}}));
});

test('Madhan reports unsupported WebGPU without downloading its large model',async({page,context})=>{
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:`self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test-hugo',revision:'test',provider:'WebAssembly CPU',threads:1,sampleRate:24000,loadMs:0,cached:true,warmed:true}});`}));
  await context.route('**/engine/madhan.worker.js',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:'Object.defineProperty(navigator,"gpu",{value:undefined});\n'+await response.text()});
  });
  const downloads:string[]=[];
  await context.route(/\/(?:Dijo-404\/madhan-6-browser|madhan-preview)\//,route=>{downloads.push(route.request().url());return route.abort();});
  await page.goto('/');
  await page.getByRole('button',{name:/Voice: Hugo/}).click();
  await page.getByRole('menuitemradio',{name:/Madhan/}).click();
  const error=page.getByRole('alert').filter({hasText:'Madhan needs hardware WebGPU'});
  await expect(error).toBeVisible();
  expect(downloads).toEqual([]);
  await page.getByRole('button',{name:/Voice: Madhan/}).click();
  await page.getByRole('menuitemradio',{name:/Hugo/}).click();
  await expect(error).toHaveCount(0);
});

for(const failure of ['rejected','already lost'])test(`${failure==='rejected'?'A':'An'} ${failure} GPU device starts no model download`,async({page,context})=>{
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:`self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test-hugo',revision:'test',provider:'WebAssembly CPU',threads:1,sampleRate:24000,loadMs:0,cached:true,warmed:true}});`}));
  await context.route('**/engine/madhan.worker.js',async route=>{
    const response=await route.fetch();
    const requestDevice=failure==='rejected'?`async()=>{throw new Error('driver unavailable');}`:`async()=>({lost:Promise.resolve({reason:'unknown'}),destroy(){}})`;
    await route.fulfill({response,body:`Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>({info:{isFallbackAdapter:false},features:new Set(['shader-f16']),requestDevice:${requestDevice}})}});\n`+await response.text()});
  });
  const downloads:string[]=[];
  await context.route(/\/(?:Dijo-404\/madhan-6-browser|madhan-preview)\//,route=>{downloads.push(route.request().url());return route.fulfill({json:{}});});
  await page.goto('/');
  await page.getByRole('button',{name:/Voice: Hugo/}).click();
  await page.getByRole('menuitemradio',{name:/Madhan/}).click();
  await expect(page.getByRole('alert').filter({hasText:'Madhan could not start a GPU device'})).toBeVisible();
  expect(downloads).toEqual([]);
});

test('selected Madhan assets generate replayable WAV audio and discard a stopped job',async({page,context},testInfo)=>{
  test.skip(!process.env.KURAL_TEST_MADHAN,'Set KURAL_TEST_MADHAN=1 for the real large-model WebGPU test.');
  test.setTimeout(600000);
  await context.route('**/engine/madhan.worker.js',async route=>{
    const response=await route.fetch();
    const seeded=`let seed=42;self.addEventListener('message',({data})=>{if(data.type==='generate')seed=42;});Math.random=()=>{seed=(seed+0x6d2b79f5)>>>0;let n=seed;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return ((n^(n>>>14))>>>0)/4294967296;};\n`;
    await route.fulfill({response,body:seeded+await response.text()});
  });
  await page.addInitScript(`{
    window.__madhanMessages=[];window.__madhanJobs=[];window.__madhanWavs=[];window.__madhanInfos=[];
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(...args){super(...args);if(String(args[0]).includes('madhan.worker')){
        const post=this.postMessage.bind(this);this.postMessage=(...values)=>{if(values[0].type==='generate')window.__madhanJobs.push(values[0].job);return post(...values);};
        this.addEventListener('message',({data})=>{window.__madhanMessages.push({type:data.type,job:data.job});if(data.type==='ready')window.__madhanInfos.push(data.info);});
      }}
    };
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{if(blob.type==='audio/wav')window.__madhanWavs.push(blob.arrayBuffer().then(bytes=>Array.from(new Uint8Array(bytes))));return create(blob);};
  }`);
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:`self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test-hugo',revision:'test',provider:'WebAssembly CPU',threads:1,sampleRate:24000,loadMs:0,cached:true,warmed:true}});`}));
  await mockAnswer(page,'We finished the project together.');
  await page.goto('/');
  await page.getByRole('button',{name:/Voice: Hugo/}).click();
  await page.getByRole('menuitemradio',{name:/Madhan/}).click();
  await waitForVoice(page);
  await page.getByRole('button',{name:'Speech settings'}).click();
  await page.getByLabel('Sample rate',{exact:true}).selectOption('24000');
  await page.keyboard.press('Escape');
  await ask(page);
  await expect.poll(()=>page.evaluate(()=>((window as unknown as {__madhanJobs:string[]}).__madhanJobs).length)).toBeGreaterThan(0);
  const stopped=await page.evaluate(()=>(window as unknown as {__madhanJobs:string[]}).__madhanJobs[0]);
  await page.getByRole('button',{name:'Stop speaking',exact:true}).click();
  await ask(page);
  await waitForRecording(page);
  const records=await page.evaluate(async()=>{
    const state=window as unknown as {__madhanMessages:{type:string;job?:string}[];__madhanWavs:Promise<number[]>[];__madhanInfos:{model:string;revision:string}[]};
    return {messages:state.__madhanMessages,wavs:await Promise.all(state.__madhanWavs),infos:state.__madhanInfos};
  });
  expect(records.infos.at(-1)?.model).toBe('Dijo-404/madhan-6-browser');
  if(process.env.KURAL_TEST_MADHAN_REVISION)expect(records.infos.at(-1)?.revision).toBe(process.env.KURAL_TEST_MADHAN_REVISION);
  expect(records.messages.filter(m=>m.job===stopped&&['chunk','complete'].includes(m.type))).toEqual([]);
  expect(records.wavs).toHaveLength(1);
  const bytes=Uint8Array.from(records.wavs[0]),view=new DataView(bytes.buffer);
  expect(new TextDecoder().decode(bytes.subarray(0,4))).toBe('RIFF');
  expect(view.getUint16(20,true)).toBe(3);expect(view.getUint32(24,true)).toBe(24000);
  expect(bytes.length).toBeGreaterThan(24000*4);
  const samples=new Float32Array(bytes.buffer,44,(bytes.length-44)/4);let peak=0;
  for(const sample of samples){expect(Number.isFinite(sample)).toBe(true);peak=Math.max(peak,Math.abs(sample));}
  expect(peak).toBeGreaterThan(.001);expect(peak).toBeLessThanOrEqual(1);
  const output=testInfo.outputPath('madhan-hosted.wav');await mkdir(dirname(output),{recursive:true});await writeFile(output,bytes);
  await page.getByRole('button',{name:'Play this answer aloud'}).last().click();
  await expect(page.getByRole('button',{name:'Stop playing this answer'})).toBeVisible();
  await page.getByRole('button',{name:'Stop playing this answer'}).click();
  await page.getByRole('button',{name:/Voice: Madhan/}).click();
  await page.getByRole('menuitemradio',{name:/Hugo/}).click();
  await waitForVoice(page);
});

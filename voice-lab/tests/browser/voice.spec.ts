import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

test('single-card demo renders and plays real browser speech',async({page,context})=>{
  // Optional pinned fixtures isolate UI/inference checks from asset-host availability.
  // Without this explicit setting, this test still exercises real model downloads.
  if(process.env.KURAL_TEST_MODEL_DIR){
    const expected:Record<string,string>={
      'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e',
      'voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
    };
    for(const [filename,sha256] of Object.entries(expected)){
      const bytes=await readFile(resolve(process.env.KURAL_TEST_MODEL_DIR,filename));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
      await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+filename,route=>route.fulfill({contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'},body:bytes}));
    }
  }
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.addInitScript(()=>{
    const audit={workers:0,generations:[] as {job?:string;text?:string}[],engine:null as {threads:number;isolated:boolean}|null};Object.assign(window,{__speechAudit:audit});
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(...args:ConstructorParameters<typeof Worker>){super(...args);audit.workers++;this.addEventListener('message',({data})=>{if(data.type==='ready')audit.engine=data.info;});}
      postMessage(message:unknown,options?:Transferable[]|StructuredSerializeOptions){
        const data=message as {type?:string;job?:string;text?:string};
        if(data?.type==='generate')audit.generations.push({job:data.job,text:data.text});
        if(Array.isArray(options))super.postMessage(message,options);else super.postMessage(message,options);
      }
    };
  });
  const audit=()=>page.evaluate(()=>(window as unknown as {__speechAudit:{workers:number;generations:{job:string;text:string}[];engine:{threads:number;isolated:boolean}|null}}).__speechAudit);
  const requests:{method:string;url:string}[]=[];
  context.on('request',request=>{const url=new URL(request.url());requests.push({method:request.method(),url:url.origin+url.pathname});});
  const errors:string[]=[];page.on('pageerror',e=>{errors.push(e.message);console.log('Page error:',e.message);});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Kural TTS'})).toBeVisible();
  await expect(page.getByLabel('Speed:',{exact:true})).toHaveValue('1.2');
  await expect(page.getByText(/WebGPU|comparison|benchmark|blind listening|Sponsor|GitHub|Piper/i)).toHaveCount(0);
  await expect(page.getByTestId('word-count')).toHaveText('39');
  await expect(page.getByTestId('character-count')).toHaveText('215');
  // Next.js also exposes a route-announcer alert outside the application.
  await expect(page.getByRole('button',{name:'Play',exact:true}).or(page.locator('main').getByRole('alert'))).toBeVisible({timeout:240000});
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
  expect(await page.evaluate(()=>crossOriginIsolated)).toBe(true);
  expect((await audit()).engine).toMatchObject({threads:1,isolated:true});
  const loadedWorkers=(await audit()).workers;
  await page.screenshot({path:'test-results/demo-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Copy text',exact:true}).click();
  await expect(page.getByRole('button',{name:'Text copied'})).toBeVisible();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('When I arrived at the station');
  await page.getByRole('button',{name:'Switch to dark mode'}).click();
  await expect(page.locator('.demo-shell')).toHaveClass('demo-shell dark');
  await page.screenshot({path:'test-results/demo-dark.png',fullPage:true});
  await page.getByRole('button',{name:'Switch to light mode'}).click();
  // With the model ready, fresh synthesis and export must work with all networking disabled.
  await context.setOffline(true);
  await page.getByLabel('Text to speak').fill('Hello there. Your voice is ready.');
  await expect(page.getByTestId('word-count')).toHaveText('6');
  await page.getByLabel('Voice:',{exact:true}).selectOption('Jasper');
  await expect(page.getByLabel('Speed:',{exact:true})).toHaveValue('1.2');
  await page.getByLabel('Sample Rate:',{exact:true}).selectOption('48000');
  await page.getByLabel('Speed:',{exact:true}).focus();
  await page.keyboard.press('Home');
  for(let i=0;i<7;i++)await page.keyboard.press('ArrowRight');
  await expect(page.locator('output')).toHaveText('1.2x');
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.getByRole('button',{name:'Stop playback'})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:90000});
  const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Download Audio'}).click();
  const download=await downloadPromise;expect(download.suggestedFilename()).toBe('kural-jasper.wav');await download.saveAs('test-results/demo-speech.wav');
  const data=await readFile('test-results/demo-speech.wav');
  const header=new DataView(data.buffer,data.byteOffset,data.byteLength);
  expect(new TextDecoder().decode(data.subarray(0,4))).toBe('RIFF');expect(header.getUint32(24,true)).toBe(48000);
  expect(data.length).toBeGreaterThan(48000*4);expect(header.getUint32(40,true)).toBe(data.length-44);
  await writeFile('test-results/network-audit.json',JSON.stringify({offlineSynthesis:true,offlineWavExport:true,requests},null,2));
  expect(requests.filter(r=>r.method==='POST')).toHaveLength(0);
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:30000});
  // Replay uses the already generated speech; Stop halts the audio.
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.getByRole('button',{name:'Stop playback'}).click();
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
  await page.getByLabel('Text to speak').fill('');
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeDisabled();
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Enter some text');
  await context.setOffline(false);
  await page.getByLabel('Text to speak').fill('A little story begins with a single word.');
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.getByRole('button',{name:'Stop playback'}).click();
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:90000});
  // Auto-play uses the real warmed worker, with no network and no model reload on edits.
  await context.setOffline(true);
  // Control the page's debounce clock; the real speech worker and audio still run normally.
  await page.clock.install({time:new Date('2026-09-08T12:00:00Z')});
  await page.clock.pauseAt(new Date('2026-09-08T12:00:01Z'));
  const toggle=page.getByRole('switch',{name:'Auto-play while typing'}),input=page.getByLabel('Text to speak');
  await expect(toggle).not.toBeChecked();
  await toggle.click();await expect(toggle).toBeChecked();
  const initialJobs=(await audit()).generations.length;
  await input.fill('This is the first draft.');
  await page.clock.runFor(180);
  await input.fill('Hello from auto-play.');
  await page.clock.runFor(701);
  await expect.poll(async()=>(await audit()).generations.length).toBe(initialJobs+1);
  expect((await audit()).generations.at(-1)?.text).toBe('Hello from auto-play.');
  await expect(input).toBeEditable();
  await input.fill('Only the latest words should play.');
  await page.clock.runFor(701);
  await expect.poll(async()=>(await audit()).generations.length).toBe(initialJobs+2);
  await page.clock.resume();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:90000});
  expect((await audit()).generations.at(-1)?.text).toBe('Only the latest words should play.');
  await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+60000));
  await input.fill('Cancel this pending text.');
  await toggle.click();await expect(toggle).not.toBeChecked();
  await page.clock.runFor(950);
  expect((await audit()).generations.length).toBe(initialJobs+2);
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
  await toggle.click();
  await input.fill('Clear this before speaking.');await input.fill('');
  await page.clock.runFor(950);expect((await audit()).generations.length).toBe(initialJobs+2);
  await input.dispatchEvent('compositionstart');await input.fill('Composing a sentence.');
  await page.clock.runFor(950);expect((await audit()).generations.length).toBe(initialJobs+2);
  await input.dispatchEvent('compositionend');
  await page.clock.runFor(701);
  await expect.poll(async()=>(await audit()).generations.length).toBe(initialJobs+3);
  await toggle.click();
  await page.clock.resume();
  expect((await audit()).workers).toBe(loadedWorkers);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/demo-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('a page without isolation falls back to one thread and generates fresh speech',async({page,context})=>{
  await page.route('**/__fallback_check',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>CPU fallback check</title>'}));
  await page.goto('/__fallback_check');
  expect(await page.evaluate(()=>crossOriginIsolated)).toBe(false);
  const engine=await page.evaluate(async()=>{
    const worker=new Worker('/engine/tts.worker.js',{type:'module'});
    Object.assign(window,{fallbackWorker:worker});
    return await new Promise<{threads:number;isolated:boolean}>((resolve,reject)=>{
      worker.onerror=event=>reject(new Error(event.message));
      worker.onmessage=({data})=>{
        if(data.type==='ready')resolve(data.info);
        if(data.type==='error')reject(new Error(data.message));
      };
      worker.postMessage({type:'load',threads:4});
    });
  });
  expect(engine).toMatchObject({threads:1,isolated:false});
  await context.setOffline(true);
  const audio=await page.evaluate(async()=>{
    const worker=(window as unknown as {fallbackWorker:Worker}).fallbackWorker;
    return await new Promise<{samples:number;finite:boolean;peak:number;chunks:number}>((resolve,reject)=>{
      let chunks=0;
      worker.onmessage=({data})=>{
        if(data.type==='error'){worker.terminate();reject(new Error(data.message));}
        if(data.type==='chunk')chunks++;
        if(data.type==='complete'){
          let peak=0;for(const sample of data.pcm)peak=Math.max(peak,Math.abs(sample));
          const result={samples:data.pcm.length,finite:data.pcm.every(Number.isFinite),peak,chunks};
          worker.terminate();resolve(result);
        }
      };
      worker.postMessage({type:'generate',job:'fallback',text:'Are you coming? Please wait for me.',voice:'Luna',speed:1});
    });
  });
  expect(audio.finite).toBe(true);
  expect(audio.samples).toBeGreaterThan(24000);
  expect(audio.peak).toBeGreaterThan(0.001);
  expect(audio.chunks).toBeGreaterThan(1);
});

import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

test('single-card demo renders and plays real browser speech',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.addInitScript(()=>{
    const audit={workers:0,generations:[] as {job?:string;text?:string}[]};Object.assign(window,{__speechAudit:audit});
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(...args:ConstructorParameters<typeof Worker>){super(...args);audit.workers++;}
      postMessage(message:unknown,options?:Transferable[]|StructuredSerializeOptions){
        const data=message as {type?:string;job?:string;text?:string};
        if(data?.type==='generate')audit.generations.push({job:data.job,text:data.text});
        if(Array.isArray(options))super.postMessage(message,options);else super.postMessage(message,options);
      }
    };
  });
  const audit=()=>page.evaluate(()=>(window as unknown as {__speechAudit:{workers:number;generations:{job:string;text:string}[]}}).__speechAudit);
  const requests:{method:string;url:string}[]=[];
  context.on('request',request=>{const url=new URL(request.url());requests.push({method:request.method(),url:url.origin+url.pathname});});
  const errors:string[]=[];page.on('pageerror',e=>{errors.push(e.message);console.log('Page error:',e.message);});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Kural TTS'})).toBeVisible();
  await expect(page.getByText(/WebGPU|comparison|benchmark|blind listening|Sponsor|GitHub|Piper/i)).toHaveCount(0);
  await expect(page.getByTestId('word-count')).toHaveText('39');
  await expect(page.getByTestId('character-count')).toHaveText('215');
  await expect(page.getByRole('button',{name:'Play',exact:true}).or(page.getByRole('alert'))).toBeVisible({timeout:240000});
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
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
  await expect(page.getByRole('alert')).toContainText('Enter some text');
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

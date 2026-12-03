import {test,expect} from '@playwright/test';
import {copyFile,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {ask,mockAnswer,waitForRecording,waitForVoice} from './helpers';

// This exercises the live folder watcher. Run against `npm run dev`, not an immutable production build.
test('a copied package appears without reloading and speaks an assistant answer through the shared ONNX worker',async({page})=>{
  test.skip(process.env.KURAL_TEST_DISCOVERY!=='1','Set KURAL_TEST_DISCOVERY=1 with npm run dev running.');
  const folder='test_import_'+Date.now(),destination=resolve('public',folder),source=resolve('public/jack');
  const errors:string[]=[];let navigations=0;
  await page.addInitScript(()=>{
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=(object:Blob|MediaSource)=>{
      const url=create(object);
      if(object instanceof Blob&&object.type==='audio/wav')(window as Window&{recording?:string}).recording=url;
      return url;
    };
  });
  page.on('pageerror',error=>errors.push(error.message));
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++;});
  const workers:string[]=[];page.on('worker',worker=>workers.push(worker.url()));
  // Use the shipped local model for startup so this test needs no hosted-model download.
  await page.route('**/voices.json',async route=>{
    const response=await route.fetch();const catalog=await response.json();
    await route.fulfill({json:{...catalog,defaultVoice:'local:jack'}});
  });
  await page.route('**/api/clone?*',route=>route.fulfill({status:404,json:{error:'Disabled in this test'}}));
  await mockAnswer(page,'Hello from the imported voice. This answer became speech in your browser.');
  try{
    await page.goto('/');await waitForVoice(page);
    const initialNavigations=navigations,initialWorkers=workers.length;
    await mkdir(destination);
    await Promise.all([
      copyFile(resolve(source,'jack.onnx'),resolve(destination,'renamed-model.onnx')),
      copyFile(resolve(source,'style.bin'),resolve(destination,'style.bin')),
      copyFile(resolve(source,'lexicon.json'),resolve(destination,'lexicon.json')),
    ]);
    const meta=JSON.parse(await readFile(resolve(source,'meta.json'),'utf8'));
    await writeFile(resolve(destination,'meta.json'),JSON.stringify({...meta,model:'renamed-model.onnx',displayName:'Imported Test Voice'}));
    await page.getByRole('button',{name:'Voice: Jack. Change voice'}).click();
    const option=page.getByRole('menuitemradio',{name:/Imported Test Voice/});
    await expect(option).toBeVisible({timeout:20000});
    expect(navigations).toBe(initialNavigations);
    expect(workers.length).toBe(initialWorkers);
    await option.click();await waitForVoice(page);
    expect(workers.at(-1)).toContain('/engine/onnx-voice.worker.js?folder='+folder);
    await ask(page,'Say hello with my new voice.');await waitForRecording(page);
    await expect(page.locator('.chat-row.assistant').last()).toContainText('Hello from the imported voice.');
    const recording=await page.evaluate(()=>(window as Window&{recording?:string}).recording);
    expect(recording).toMatch(/^blob:/);
    const audio=await page.evaluate(async url=>{
      const bytes=await (await fetch(url!)).arrayBuffer(),view=new DataView(bytes);
      let peak=0;for(let i=44;i<bytes.byteLength;i+=4){const value=view.getFloat32(i,true);if(!Number.isFinite(value))throw new Error('Invalid audio sample');peak=Math.max(peak,Math.abs(value));}
      return {length:bytes.byteLength,rate:view.getUint32(24,true),peak};
    },recording);
    expect(audio.length).toBeGreaterThan(48000);expect(audio.rate).toBe(48000);expect(audio.peak).toBeGreaterThan(.001);
    await page.getByRole('button',{name:'Play this answer aloud'}).click();
    await expect(page.getByRole('button',{name:'Stop playing this answer'})).toBeVisible();
    await page.getByRole('button',{name:'Stop playing this answer'}).click();
    // Removing a package updates the menu and falls back to an available voice.
    await rm(destination,{recursive:true,force:true});
    await expect(page.getByRole('button',{name:'Voice: Jack. Change voice'})).toBeVisible({timeout:20000});
    expect(errors).toEqual([]);
  }finally{await rm(destination,{recursive:true,force:true});}
});

import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('native service generates, exports and cancels speech without downloading the browser model',async({page,context},testInfo)=>{
  test.skip(process.env.TEST_NATIVE!=='1','Requires the native service and a frontend configured to use it.');
  // Readiness is a setup condition, separate from the warmed latency benchmark.
  await expect.poll(async()=>{
    const response=await context.request.get('/api/tts');
    const status=await response.json();return response.ok()&&status.mode==='native'&&status.ready;
  },{timeout:90000}).toBe(true);
  const requests:string[]=[],errors:string[]=[];
  context.on('request',r=>requests.push(r.url()));page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Kural TTS'})).toBeVisible();
  await expect(page.getByText('Speech is generated on the server',{exact:false})).toBeVisible({timeout:30000});
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:30000});
  const input=page.getByLabel('Text to speak');
  await input.fill('Hello there. Your voice is ready.');
  await page.getByLabel('Voice:',{exact:true}).selectOption('Jasper');
  await page.getByLabel('Sample Rate:',{exact:true}).selectOption('48000');
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:60000});
  const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Download Audio'}).click();
  const download=await downloadPromise;await download.saveAs(testInfo.outputPath('native-ui.wav'));
  const wav=await readFile(testInfo.outputPath('native-ui.wav'));assertHeader(wav);
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:30000});
  const generationsBeforeReplay=requests.filter(url=>url.endsWith('/api/tts')).length;
  await page.getByRole('button',{name:'Play',exact:true}).click();await page.getByRole('button',{name:'Stop playback'}).click();
  expect(requests.filter(url=>url.endsWith('/api/tts')).length).toBe(generationsBeforeReplay);
  await input.fill('Cancel this speech before it finishes.');
  await page.getByRole('button',{name:'Play',exact:true}).click();await page.getByRole('button',{name:'Stop playback'}).click();
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeDisabled();
  await page.waitForTimeout(500);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  // Rapid pending edits should submit only the latest text after the debounce.
  await page.getByRole('switch',{name:'Auto-play while typing'}).click();
  await input.fill('First draft.');await input.fill('Hello again.');
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:60000});
  await page.getByRole('switch',{name:'Auto-play while typing'}).click();
  expect(requests.some(url=>url.includes('huggingface.co')||url.includes('/ort/')||url.includes('/tts.worker.js'))).toBe(false);
  await page.screenshot({path:testInfo.outputPath('native-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:testInfo.outputPath('native-mobile.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  // A service outage is visible; it must not silently count browser fallback as native success.
  await page.route('**/api/tts',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({mode:'native',error:'The speech service is unavailable. Please retry.'})}));
  await page.reload();await expect(page.locator('main').getByRole('alert')).toContainText('unavailable');
  await expect(page.getByRole('button',{name:'Use on-device speech'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Retry',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});
function assertHeader(bytes:Buffer){const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);expect(bytes.subarray(0,4).toString()).toBe('RIFF');expect(view.getUint32(24,true)).toBe(48000);expect(view.getUint32(40,true)).toBe(bytes.byteLength-44);expect(bytes.length).toBeGreaterThan(48000*4);}

test('manual fallback loads the browser engine and generates offline after a service outage',async({page,context})=>{
  test.skip(process.env.TEST_NATIVE!=='1','Requires the frontend native-mode test configuration.');
  await page.route('**/api/tts',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({mode:'native',error:'The speech service is unavailable. Please retry.'})}));
  const snapshot='../.cache/repo-review/models/models--KittenML--kitten-tts-nano-0.8/snapshots/7a1db645b1f3ab9420761d87428e042b9cec3f26/';
  // Local pinned fixtures avoid repeating a model download; fresh inference remains real.
  for(const filename of ['kitten_tts_nano_v0_8.onnx','voices.npz']){
    const bytes=await readFile(snapshot+filename);
    await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+filename,route=>route.fulfill({contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'},body:bytes}));
  }
  const posts:string[]=[];context.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.goto('/');await expect(page.locator('main').getByRole('alert')).toContainText('unavailable');
  await page.getByRole('button',{name:'Use on-device speech'}).click();
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:240000});
  await expect(page.getByText('Speech is generated on the server',{exact:false})).toHaveCount(0);
  await context.setOffline(true);
  await page.getByLabel('Text to speak').fill('Your on-device voice is ready.');
  await page.getByLabel('Voice:',{exact:true}).selectOption('Jasper');
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:90000});
  expect(posts).toEqual([]);await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
});

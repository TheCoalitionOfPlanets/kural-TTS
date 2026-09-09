import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

test.use({channel:'chrome'});
for(const noGpu of [false,true])test(noGpu?'GPU control falls back when WebGPU is unavailable':'GPU control generates and exports real speech',async({page,context})=>{
  test.skip(!process.env.KURAL_TEST_MODEL_DIR,'Set KURAL_TEST_MODEL_DIR to the pinned Nano model directory.');
  const hashes:Record<string,string>={
    'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e',
    'voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
  };
  for(const [name,hash] of Object.entries(hashes)){
    const bytes=await readFile(resolve(process.env.KURAL_TEST_MODEL_DIR!,name));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
    await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+name,route=>route.fulfill({body:bytes,contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'}}));
  }
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  if(noGpu)await context.route('**/engine/webgpu.worker.js',async route=>{
    const response=await route.fetch();await route.fulfill({response,body:'Object.defineProperty(navigator,"gpu",{value:undefined});\n'+await response.text()});
  });
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:180000});
  await page.getByLabel('Use GPU acceleration (experimental)',{exact:true}).check();
  await expect(page.getByText(noGpu?'Using CPU fallback':'GPU acceleration active',{exact:false})).toBeVisible({timeout:240000});
  await context.setOffline(true);
  await page.getByLabel('Text to speak').fill('Hello there. The speech engine is ready.');
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:120000});
  const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Download Audio'}).click();
  const file=await downloaded;const bytes=await readFile((await file.path())!);
  expect(new TextDecoder().decode(bytes.subarray(0,4))).toBe('RIFF');expect(new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(24,true)).toBe(24000);expect(bytes.length).toBeGreaterThan(24000);
  // Switching backends creates a new worker and can fetch its runtime assets.
  await context.setOffline(false);
  await page.getByLabel('Use GPU acceleration (experimental)',{exact:true}).uncheck();
  await expect(page.getByRole('button',{name:'Play',exact:true})).toBeEnabled({timeout:120000});
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeDisabled();
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);expect(errors).toEqual([]);
});

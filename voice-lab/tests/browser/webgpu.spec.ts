import {test,expect} from '@playwright/test';
import {ask,mockAnswer,usePinnedModel,waitForRecording,waitForVoice} from './helpers';

test.use({channel:'chrome'});
for(const noGpu of [false,true])test(noGpu?'GPU requests recover on CPU when WebGPU is unavailable':'GPU requests produce a replayable answer',async({page,context})=>{
  test.skip(!process.env.KURAL_TEST_MODEL_DIR,'Set KURAL_TEST_MODEL_DIR to the pinned Nano model directory.');
  await usePinnedModel(context);await mockAnswer(page);
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  if(noGpu)await context.route('**/engine/webgpu.worker.js',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:'Object.defineProperty(navigator,"gpu",{value:undefined});\n'+await response.text()});
  });
  await page.goto('/');await waitForVoice(page);
  await page.getByRole('button',{name:'Speech settings'}).click();
  await page.getByRole('switch',{name:'GPU acceleration'}).check();
  await expect(page.getByText(noGpu?'Using CPU fallback':'GPU acceleration active',{exact:true})).toBeVisible({timeout:240000});
  await page.keyboard.press('Escape');await ask(page);await waitForRecording(page);
  await page.getByRole('button',{name:'Speech settings'}).click();
  await page.getByRole('switch',{name:/GPU acceleration/}).uncheck();
  await page.keyboard.press('Escape');await waitForVoice(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

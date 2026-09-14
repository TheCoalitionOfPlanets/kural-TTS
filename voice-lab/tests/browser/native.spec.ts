import {test,expect} from '@playwright/test';
import {ask,mockAnswer,usePinnedModel,waitForRecording,waitForVoice} from './helpers';

test('the native service speaks an answer without downloading the browser model',async({page,context})=>{
  test.skip(process.env.TEST_NATIVE!=='1','Requires a frontend configured with the native service.');
  await expect.poll(async()=>{
    const response=await context.request.get('/api/tts');
    const status=await response.json();return response.ok()&&status.mode==='native'&&status.ready;
  },{timeout:90000}).toBe(true);
  const downloads:string[]=[];
  page.on('request',request=>{if(request.url().includes('huggingface.co'))downloads.push(request.url());});
  await mockAnswer(page);await page.goto('/');await waitForVoice(page);
  await ask(page);await waitForRecording(page);
  expect(downloads).toEqual([]);
});

test('a native service outage can be recovered with on-device speech',async({page,context})=>{
  await usePinnedModel(context);
  await page.route('**/api/tts',route=>route.fulfill({status:503,json:{mode:'native',error:'The speech service is unavailable.'}}));
  await mockAnswer(page);await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('unavailable');
  await page.getByRole('button',{name:'Speech settings'}).click();
  await page.getByRole('button',{name:'Use on-device speech'}).click();
  await page.keyboard.press('Escape');await waitForVoice(page);
  await ask(page);await waitForRecording(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

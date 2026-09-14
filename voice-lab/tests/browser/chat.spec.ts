import {test,expect} from '@playwright/test';
import {ask,mockAnswer,usePinnedModel,waitForRecording,waitForVoice} from './helpers';

test.beforeEach(async({page,context})=>{
  await usePinnedModel(context);
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
});

test('a controlled answer produces real browser speech and a reusable recording',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  const answer='The morning light fills the garden with warmth. A gentle breeze moves through the trees, and the birds sing above the path.';
  await mockAnswer(page,answer);
  await page.goto('/');await waitForVoice(page);
  await ask(page);await waitForRecording(page);
  await expect(page.locator('.chat-row.assistant').last()).toContainText(answer);
  await page.getByRole('button',{name:'Play this answer aloud'}).click();
  await expect(page.getByRole('button',{name:'Stop playing this answer'})).toBeVisible();
  await page.getByRole('button',{name:'Stop playing this answer'}).click();
  expect(errors).toEqual([]);
});

test('stopping speech lets the next question start with its own answer',async({page})=>{
  await mockAnswer(page,'The harbour is quiet this morning. '.repeat(12));
  await page.goto('/');await waitForVoice(page);await ask(page,'Describe the harbour.');
  await page.getByRole('button',{name:'Stop speaking',exact:true}).click();
  await expect(page.getByTestId('engine-status')).toContainText('Press Enter');
  await mockAnswer(page,'The garden is sunny today.');
  await ask(page,'Describe the garden.');await waitForRecording(page);
  const last=page.locator('.chat-row.assistant').last();
  await expect(last).toContainText('The garden is sunny today.');
  await expect(last).not.toContainText('harbour');
});

test('a chat failure leaves the composer available for retry',async({page})=>{
  await page.route('**/api/chat',route=>route.fulfill({status:503,json:{error:'The assistant is unavailable.'}}));
  await page.goto('/');await waitForVoice(page);await ask(page);
  await expect(page.getByRole('alert')).toContainText('The assistant is unavailable.');
  await expect(page.getByLabel('Ask the assistant',{exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Stop speaking',exact:true})).toHaveCount(0);
});

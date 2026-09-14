import {test,expect} from '@playwright/test';
import {usePinnedModel,waitForVoice} from './helpers';

test('chat settings, keyboard access, theme and mobile layout work with the current UI',async({page,context})=>{
  await usePinnedModel(context);
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.goto('/');await waitForVoice(page);
  await expect(page.getByRole('heading',{name:'Kural TTS'})).toBeVisible();
  const settings=page.getByRole('button',{name:'Speech settings'});
  await settings.click();
  await expect(page.getByRole('dialog',{name:'Voice & playback'})).toBeFocused();
  await page.getByLabel('Sample rate',{exact:true}).selectOption('24000');
  await page.keyboard.press('Escape');await expect(settings).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Switch to dark mode'}).click();
  await expect(page.locator('.chat-shell')).toHaveClass(/dark/);
  await page.reload();await waitForVoice(page);
  await expect(page.getByRole('button',{name:'Switch to light mode'})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByLabel('Ask the assistant',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

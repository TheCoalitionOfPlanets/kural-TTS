import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('loads the real model and completes a browser comparison',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')console.log('Browser console:',message.text());});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Hear the difference. Measure the progress.'})).toBeVisible();
  await expect(page.getByTestId('engine-status').filter({hasText:'Ready'}).or(page.getByRole('alert'))).toBeVisible({timeout:240000});
  await expect(page.getByTestId('engine-status')).toContainText('Ready');
  await page.screenshot({path:'test-results/desktop-initial.png',fullPage:true});
  await page.getByLabel('Trials',{exact:true}).selectOption('3');
  await page.getByRole('button',{name:'Compare voices'}).click();
  await expect(page.getByRole('button',{name:'Export results'})).toBeVisible({timeout:180000});
  await expect(page.getByTestId('original-first')).not.toContainText('—');
  await expect(page.getByTestId('enhanced-first')).not.toContainText('—');
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export results'}).click();const download=await downloadPromise;
  await download.saveAs('test-results/browser-benchmark.json');
  const report=JSON.parse(await readFile('test-results/browser-benchmark.json','utf8'));
  for(const mode of ['original','enhanced']){
    const result=report.results[mode];expect(result.trials).toHaveLength(3);
    for(const trial of result.trials){expect(trial.firstMs).toBeGreaterThan(0);expect(trial.totalMs).toBeGreaterThanOrEqual(trial.firstMs);expect(trial.duration).toBeGreaterThan(1);expect(Number.isFinite(trial.rtf)).toBe(true);}
  }
  await page.getByRole('button',{name:'Listen to clip A'}).click();
  await expect(page.getByRole('button',{name:'Listen to clip A Listened'})).toBeVisible({timeout:60000});
  await page.getByRole('button',{name:'Listen to clip B'}).click();
  await expect(page.getByRole('button',{name:'Clip A feels more natural'})).toBeEnabled({timeout:60000});
  // A test click validates the controls only; it is not human quality evidence.
  await page.getByRole('button',{name:'No clear difference',exact:true}).click();
  await expect(page.getByText('You heard no clear difference.',{exact:false})).toBeVisible();
  await page.screenshot({path:'test-results/desktop-results.png',fullPage:true});
  expect(errors).toEqual([]);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/mobile-results.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByTestId('engine-status')).toContainText('Ready · cached',{timeout:90000});
  await page.getByLabel('Text to synthesize').fill('');
  await page.getByRole('button',{name:'Compare voices'}).click();
  await expect(page.getByRole('alert')).toHaveText('Enter some text to compare.');
  await page.getByRole('button',{name:'Conversation',exact:true}).click();
  await page.getByRole('button',{name:'Compare voices'}).click();
  await page.getByRole('button',{name:'Cancel comparison'}).click();
  await expect(page.getByTestId('engine-status')).toContainText('Ready · cached',{timeout:90000});
  await expect(page.getByRole('button',{name:'Compare voices'})).toBeEnabled();
});

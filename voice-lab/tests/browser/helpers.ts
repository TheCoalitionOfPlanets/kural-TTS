import {expect,type BrowserContext,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';

export async function usePinnedModel(context:BrowserContext){
  const directory=process.env.KURAL_TEST_MODEL_DIR;
  if(!directory)return;
  const hashes:Record<string,string>={
    'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e',
    'voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
  };
  for(const [filename,hash] of Object.entries(hashes)){
    const body=await readFile(resolve(directory,filename));
    expect(createHash('sha256').update(body).digest('hex')).toBe(hash);
    await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+filename,route=>route.fulfill({body,contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'}}));
  }
}

export async function mockAnswer(page:Page,answer='Hello there. Your voice is ready.'){
  await page.route('**/api/chat',route=>route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({delta:answer})+'\n'+JSON.stringify({done:true})+'\n'}));
}

export async function waitForVoice(page:Page){
  await expect(page.getByLabel('Ask the assistant',{exact:true})).toBeEnabled({timeout:300000});
}

export async function ask(page:Page,prompt='Say hello.'){
  await page.getByLabel('Ask the assistant',{exact:true}).fill(prompt);
  await page.getByRole('button',{name:'Send',exact:true}).click();
}

export async function waitForRecording(page:Page){
  await expect(page.getByRole('button',{name:'Play this answer aloud'}).last()).toBeEnabled({timeout:180000});
}

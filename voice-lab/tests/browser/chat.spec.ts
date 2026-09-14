import {test,expect} from '@playwright/test';

type Audit={clickAt:number;requests:{text:string;continuation?:boolean;at:number}[];completes:{at:number;samples:number}[];starts:{at:number;when:number;duration:number}[];errors:string[]};

test('a Groq answer streams into speech without gaps',async({page})=>{
  const consoleErrors:string[]=[];
  page.on('pageerror',e=>consoleErrors.push(String(e)));
  // The demo ships no favicon, and that 404 is not this feature's business.
  const ignore=(url:string)=>url.endsWith('/favicon.ico');
  page.on('console',m=>{if(m.type()==='error'&&!ignore(m.location().url))consoleErrors.push(m.text()+' @ '+m.location().url);});
  page.on('response',r=>{if(r.status()>=400&&!ignore(r.url()))consoleErrors.push(r.status()+' '+r.url());});
  await page.addInitScript(()=>{
    const audit:Audit={clickAt:0,requests:[],completes:[],starts:[],errors:[]};
    Object.assign(window,{audit});
    document.addEventListener('click',event=>{
      if((event.target as Element)?.closest('button')?.textContent?.trim()==='Ask AI')audit.clickAt=performance.now();
    },true);
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker{
      constructor(...args:ConstructorParameters<typeof Worker>){
        super(...args);
        this.addEventListener('message',({data})=>{
          if(data.type==='complete')audit.completes.push({at:performance.now(),samples:data.pcm.length});
          if(data.type==='error')audit.errors.push(data.message);
        });
      }
      postMessage(message:unknown,options?:Transferable[]|StructuredSerializeOptions){
        const data=message as {type:string;text:string;continuation?:boolean};
        if(data.type==='generate')audit.requests.push({text:data.text,continuation:data.continuation,at:performance.now()});
        return super.postMessage(message as never,options as never);
      }
    };
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(when?:number,...rest:number[]){
      audit.starts.push({at:performance.now(),when:when??0,duration:this.buffer?.duration??0});
      return start.call(this,when as never,...rest as never[]);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Ask AI',exact:true})).toBeEnabled({timeout:300000});
  await page.getByLabel('Text to speak').fill('Explain in about sixty words why the sky looks blue.');
  await page.getByRole('button',{name:'Ask AI',exact:true}).click();
  await expect(page.getByTestId('engine-status')).toHaveText(/Speaking the answer/,{timeout:60000});
  const firstAudio=await page.evaluate(()=>{const a=(window as never as {audit:Audit}).audit;return a.starts[0].at-a.clickAt;});
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:120000});
  await expect(page.getByTestId('engine-status')).toHaveText('Ready',{timeout:120000});
  const audit=await page.evaluate(()=>(window as never as {audit:Audit}).audit);
  const transcript=await page.locator('.read-along p').innerText();
  // Every scheduled buffer must butt against the previous one, with no long silence.
  const gaps=audit.starts.slice(1).map((s,i)=>s.when-(audit.starts[i].when+audit.starts[i].duration));
  console.log(JSON.stringify({
    firstAudioMs:Math.round(firstAudio),
    firstRequestMs:Math.round(audit.requests[0].at-audit.clickAt),
    firstSynthesisMs:Math.round(audit.completes[0].at-audit.requests[0].at),
    firstPhraseChars:audit.requests[0].text.length,
    phrases:audit.requests.length,
    continuationFlags:audit.requests.map(r=>r.continuation),
    maxGapMs:Math.round(Math.max(0,...gaps)*1000),
    spokenSeconds:+(audit.starts.reduce((n,s)=>n+s.duration,0)).toFixed(2),
    errors:audit.errors,
    requests:audit.requests.map(r=>r.text),
    transcript,
  },null,2));
  expect(audit.errors).toEqual([]);
  expect(audit.requests.length).toBeGreaterThan(1);
  expect(audit.requests.at(-1)!.continuation).toBe(false);
  expect(Math.max(0,...gaps)).toBeLessThan(0.02);
  expect(transcript.length).toBeGreaterThan(80);
  expect(consoleErrors).toEqual([]);
});

test('stopping an answer clears it and a second question starts clean',async({page})=>{
  const consoleErrors:string[]=[];
  page.on('pageerror',e=>consoleErrors.push(String(e)));
  await page.addInitScript(()=>{
    const audit:Audit={clickAt:0,requests:[],completes:[],starts:[],errors:[]};
    Object.assign(window,{audit});
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker{
      constructor(...args:ConstructorParameters<typeof Worker>){
        super(...args);
        this.addEventListener('message',({data})=>{if(data.type==='error')audit.errors.push(data.message);});
      }
      postMessage(message:unknown,options?:Transferable[]|StructuredSerializeOptions){
        const data=message as {type:string;text:string;job:string};
        if(data.type==='generate')audit.requests.push({text:data.text,at:performance.now()});
        if(data.type==='cancel')audit.completes.push({at:performance.now(),samples:0});
        return super.postMessage(message as never,options as never);
      }
    };
  });
  await page.goto('/');
  const ask=page.getByRole('button',{name:'Ask AI',exact:true});
  await expect(ask).toBeEnabled({timeout:300000});
  const input=page.getByLabel('Text to speak');
  await input.fill('Describe a quiet harbour at dawn in about eighty words.');
  await ask.click();
  await expect(page.getByRole('button',{name:'Stop',exact:true})).toBeEnabled();
  await expect(page.getByTestId('engine-status')).toHaveText(/Speaking the answer/,{timeout:120000});
  await page.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(page.getByTestId('engine-status')).toHaveText('Ready',{timeout:20000});
  await expect(input).toBeEditable();
  const afterStop=(await page.evaluate(()=>(window as never as {audit:Audit}).audit)).requests.length;

  await input.fill('Name three colours of the rainbow.');
  await ask.click();
  await expect(page.getByTestId('engine-status')).toHaveText(/Speaking the answer/,{timeout:120000});
  await expect(page.getByTestId('engine-status')).toHaveText('Ready',{timeout:180000});
  const audit=await page.evaluate(()=>(window as never as {audit:Audit}).audit);
  // The second answer is synthesised on its own, never mixed with the abandoned one.
  const second=audit.requests.slice(afterStop);
  expect(second.length).toBeGreaterThan(0);
  expect(audit.errors).toEqual([]);
  expect(await page.locator('.read-along p').innerText()).not.toContain('harbour');
  expect(consoleErrors).toEqual([]);
});

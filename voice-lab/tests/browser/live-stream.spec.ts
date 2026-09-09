import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {LIVE_PARAGRAPH} from '../../lib/live-stream';
type StreamAudit={workers:number;engine:{provider:string;threads:number}|null;clickAt:number;wordAt:number;requests:{text:string;job:string;visible:string;at:number;continuation?:boolean}[];cancels:string[];chunks:{job:string;visible:string;at:number}[];completed:Float32Array[];starts:{at:number;duration:number;visible:string;wall:number;signal:number}[]};

test.beforeEach(async({page,context})=>{
  if(process.env.KURAL_TEST_MODEL_DIR){
    const hashes:Record<string,string>={
      'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e',
      'voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
    };
    for(const [filename,sha] of Object.entries(hashes)){
      const bytes=await readFile(resolve(process.env.KURAL_TEST_MODEL_DIR,filename));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
      await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+filename,route=>route.fulfill({contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'},body:bytes}));
    }
  }
  await page.addInitScript(()=>{
    const audit:StreamAudit={workers:0,engine:null,clickAt:0,wordAt:0,requests:[],cancels:[],chunks:[],completed:[],starts:[]};
    Object.assign(window,{streamAudit:audit});
    document.addEventListener('click',event=>{
      if((event.target as Element)?.closest('button')?.textContent?.trim()==='Live Streaming'){audit.clickAt=performance.now();audit.wordAt=0;}
    },true);
    const value=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!;
    Object.defineProperty(HTMLTextAreaElement.prototype,'value',{...value,set(next:string){value.set!.call(this,next);if(next==='Welcome!')audit.wordAt=performance.now();}});
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker{
      constructor(...args:ConstructorParameters<typeof Worker>){
        super(...args);audit.workers++;
        this.addEventListener('message',({data})=>{
          if(data.type==='ready')audit.engine=data.info;
          if(data.type==='chunk')audit.chunks.push({job:data.job,visible:document.querySelector('textarea')?.value??'',at:performance.now()});
          if(data.type==='complete')audit.completed.push(data.pcm);
        });
      }
      postMessage(message:unknown,options?:Transferable[]|StructuredSerializeOptions){
        const data=message as {type:string;text:string;job:string;continuation?:boolean};
        if(data.type==='generate')audit.requests.push({text:data.text,job:data.job,visible:document.querySelector('textarea')?.value??'',at:performance.now(),continuation:data.continuation});
        if(data.type==='cancel')audit.cancels.push(data.job);
        if(Array.isArray(options))super.postMessage(message,options);else super.postMessage(message,options);
      }
    };
    const createSource=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(){
      const source=createSource.call(this),start=source.start.bind(source);
      source.start=(at=0,offset=0,duration?:number)=>{
        const wall=performance.now()+Math.max(0,at-this.currentTime)*1000;
        const pcm=source.buffer?.getChannelData(0),onset=pcm?.findIndex(sample=>Math.abs(sample)>.001)??-1;
        audit.starts.push({at,duration:source.buffer?.duration??0,visible:document.querySelector('textarea')?.value??'',wall,signal:wall+Math.max(0,onset)/(source.buffer?.sampleRate??24000)*1000});
        if(duration===undefined)start(at,offset);else start(at,offset,duration);
      };
      return source;
    };
  });
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Live Streaming',exact:true})).toBeEnabled({timeout:240000});
  await page.getByLabel('Voice:',{exact:true}).selectOption('Jasper');
  if(await page.evaluate(()=>(window as unknown as {streamAudit:StreamAudit}).streamAudit.engine?.provider==='WebAssembly CPU'))await context.setOffline(true);
});

test('live streaming starts with the first word and exports every arriving phrase exactly once',async({page},testInfo)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  // Starting a live demo must disarm edit-based Auto-play.
  const toggle=page.getByRole('switch',{name:'Auto-play while typing'});
  await toggle.click();
  await page.getByRole('button',{name:'Live Streaming',exact:true}).click();
  await expect(toggle).not.toBeChecked();await expect(toggle).toBeDisabled();
  const input=page.getByLabel('Text to speak');
  await expect(input).toHaveAttribute('readonly','');
  await expect(page.getByRole('button',{name:'Stop streaming',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:240000});
  await expect(input).toHaveValue(LIVE_PARAGRAPH);
  const report=await page.evaluate(async()=>{
    const a=(window as unknown as {streamAudit:StreamAudit}).streamAudit;
    const joined=new Float32Array(a.completed.reduce((sum,pcm)=>sum+pcm.length,0));
    let offset=0;for(const pcm of a.completed){joined.set(pcm,offset);offset+=pcm.length;}
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',joined.buffer)),n=>n.toString(16).padStart(2,'0')).join('');
    return {workers:a.workers,engine:a.engine,requests:a.requests,cancels:a.cancels,chunks:a.chunks,starts:a.starts,samples:joined.length,finite:joined.every(Number.isFinite),sha256,
      latency:{firstWordToRequestMs:a.requests[0].at-a.wordAt,clickToFirstPcmMs:a.chunks[0].at-a.clickAt,clickToScheduledAudioMs:a.starts[0].wall-a.clickAt,clickToFirstSignalMs:a.starts[0].signal-a.clickAt,maxQueueGapMs:Math.max(0,...a.starts.slice(1).map((start,i)=>(start.at-a.starts[i].at-a.starts[i].duration)*1000))}};
  });
  expect(report.workers).toBe(1);expect(report.requests.length).toBeGreaterThan(6);
  expect(report.requests[0]).toMatchObject({text:'Welcome!',visible:'Welcome!',continuation:true});
  expect(report.requests.at(-1)?.continuation).toBe(false);
  expect(report.requests.map(r=>r.text).join(' ')).toBe(LIVE_PARAGRAPH);
  expect(new Set(report.requests.map(r=>r.job)).size).toBe(1);
  for(let i=0;i<report.requests.length;i++)expect(report.requests[i].visible.startsWith(report.requests.slice(0,i+1).map(r=>r.text).join(' '))).toBe(true);
  expect(report.cancels).toEqual([]);
  expect(report.chunks[0].visible.length).toBeLessThan(LIVE_PARAGRAPH.length);
  expect(report.starts[0].visible.length).toBeLessThan(LIVE_PARAGRAPH.length);
  expect(report.starts).toHaveLength(report.chunks.length);
  expect(report.starts[0].wall-report.chunks[0].at).toBeLessThan(200);
  console.log('Streaming measurements:',JSON.stringify(report.latency));
  for(let i=1;i<report.starts.length;i++)expect(report.starts[i].at+.001).toBeGreaterThanOrEqual(report.starts[i-1].at+report.starts[i-1].duration);
  expect(report.finite).toBe(true);expect(report.samples).toBeGreaterThan(24000);
  const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Download Audio'}).click();
  const download=await downloadPromise;await download.saveAs(testInfo.outputPath('live-stream.wav'));
  const bytes=await readFile(testInfo.outputPath('live-stream.wav'));
  const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  expect(header.getUint32(24,true)).toBe(24000);expect(header.getUint32(40,true)).toBe(report.samples*4);
  expect(createHash('sha256').update(bytes.subarray(44)).digest('hex')).toBe(report.sha256);
  await testInfo.attach('stream-audit',{body:JSON.stringify(report,null,2),contentType:'application/json'});
  const stopButton=page.getByRole('button',{name:'Stop playback'});
  if(await stopButton.isVisible())await stopButton.click();
  await expect(input).toBeEditable();
  // Replay uses the combined clip, not another full-paragraph synthesis.
  await page.getByRole('button',{name:'Play',exact:true}).click();await page.getByRole('button',{name:'Stop playback'}).click();
  expect(await page.evaluate(()=>(window as unknown as {streamAudit:{requests:unknown[]}}).streamAudit.requests.length)).toBe(report.requests.length);
  await page.screenshot({path:testInfo.outputPath('live-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:testInfo.outputPath('live-mobile.png'),fullPage:true});
  const textBounds=await input.boundingBox(),buttonBounds=await page.getByRole('button',{name:'Live Streaming',exact:true}).boundingBox();
  expect(textBounds!.y+textBounds!.height).toBeLessThanOrEqual(buttonBounds!.y);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('Stop clears typing and queued speech, and a fresh request recovers after cancellation',async({page})=>{
  await page.clock.install();await page.clock.pauseAt(new Date(Date.now()+1000));
  const input=page.getByLabel('Text to speak');
  await page.getByRole('button',{name:'Live Streaming',exact:true}).click();
  await page.clock.runFor(401);
  const partial=await input.inputValue();expect(partial).toBe('Welcome! The morning');
  await page.getByRole('button',{name:'Stop streaming',exact:true}).click();
  await page.clock.runFor(2000);await expect(input).toHaveValue(partial);await expect(input).toBeEditable();
  expect(await page.evaluate(()=>(window as unknown as {streamAudit:{requests:unknown[]}}).streamAudit.requests.length)).toBe(1);
  await page.getByRole('button',{name:'Live Streaming',exact:true}).click();
  // Fill the bounded phrase backlog while inference is pending, then discard it.
  await page.clock.runFor(15000);expect((await input.inputValue()).length).toBeGreaterThan(partial.length);
  await page.getByRole('button',{name:'Stop playback'}).click();
  const before=await page.evaluate(()=>(window as unknown as {streamAudit:{requests:{text:string;job:string}[]}}).streamAudit.requests);
  expect(before.length).toBeGreaterThan(0);
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeDisabled();
  await input.fill('All clear.');await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.clock.resume();
  await expect(page.getByRole('button',{name:'Download Audio'})).toBeEnabled({timeout:90000});
  const after=await page.evaluate(()=>(window as unknown as {streamAudit:{requests:{text:string;job:string}[]}}).streamAudit.requests);
  expect(after.slice(before.length).map(r=>r.text)).toEqual(['All clear.']);
  expect(after.at(-1)?.job).not.toBe(before[0].job);
  await expect(input).toHaveValue('All clear.');
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
});

import {test,expect} from '@playwright/test';
import {mockAnswer} from './helpers';

test('hosted Madhan-tuned and Kavi-tuned synthesize in-browser on the Q7 runtime',async({page},testInfo)=>{
  test.skip(process.env.TEST_QWEN!=='1','Requires hosted Qwen configuration and the pinned tuned bundles and profiles.');
  test.setTimeout(3_600_000);
  page.setDefaultTimeout(30000);
  const speechPosts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST'&&/\/api\/(?:clone|tts)$/.test(new URL(request.url()).pathname))speechPosts.push(request.url());});
  await page.route(/\/api\/(?:clone|tts)$/,route=>route.request().method()==='POST'?route.abort():route.continue());
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',body:"self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test',sampleRate:24000,warmed:true}});"}));
  // Long enough for several phrases, so phrase boundaries are measured too.
  await mockAnswer(page,'My appointment is tomorrow morning at ten thirty. Please remind me an hour before, so I can leave on time. The clinic is across the river, and traffic near the bridge is slow after nine. I will bring the forms, my insurance card, and the questions we wrote last week. If the doctor runs late, I can wait in the cafe downstairs and read my book.');
  await page.addInitScript(()=>{
    const state={info:null as null|{provider:string;model:string;cached:boolean},records:[] as {at:number;duration:number;wallTime:number}[],chunkPhrases:[] as number[]};
    (window as unknown as {qwenCheck:typeof state}).qwenCheck=state;
    const OriginalWorker=window.Worker;
    window.Worker=class extends OriginalWorker{
      constructor(url:string|URL,options?:WorkerOptions){
        super(url,options);
        if(!String(url).includes('qwen-browser.worker'))return;
        // Each played buffer is one streamed chunk; remember which phrase request produced it.
        let phrase=-1;const post=this.postMessage.bind(this);
        this.postMessage=(message:unknown,transfer?:unknown)=>{if((message as {type?:string})?.type==='generate')phrase++;return post(message,transfer as Transferable[]);};
        this.addEventListener('message',event=>{if(event.data?.type==='ready')state.info=event.data.info;if(event.data?.type==='chunk')state.chunkPhrases.push(phrase);});
      }
    };
    const create=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(){
      const source=create.call(this),start=source.start.bind(source);
      source.start=function(at=0){
        state.records.push({at,duration:source.buffer!.duration,wallTime:performance.now()+Math.max(0,at-source.context.currentTime)*1000});
        start(at);
      };
      return source;
    };
  });
  await page.goto('/');
  for(const voice of ['Madhan-tuned','Kavi-tuned']){
    await page.reload();
    // A cold dev server can take the first click before hydration; retry until the menu opens.
    const badge=page.getByRole('button',{name:/Voice: Hugo/});
    await expect(async()=>{await badge.click();await expect(badge).toHaveAttribute('aria-expanded','true',{timeout:2000});}).toPass({timeout:120_000});
    await page.getByRole('menuitemradio').filter({has:page.locator('.voice-option-name',{hasText:new RegExp('^'+voice+'$')})}).click();
    await expect(page.getByLabel('Ask the assistant',{exact:true})).toBeEnabled({timeout:1_200_000});
    const info=await page.evaluate(()=>(window as unknown as {qwenCheck:{info:{provider:string;model:string;cached:boolean}}}).qwenCheck.info);
    expect(info.provider).toBe('WebAssembly CPU');expect(info.model).toBe(`${voice} · fine-tuned Qwen3-TTS 0.6B Q7`);
    await page.getByRole('button',{name:'Speech settings'}).click();
    // Speed is a pitch-preserving stretch of the generated audio; the tuned voices start at 1.0x.
    const slider=page.getByLabel('Speed',{exact:true});
    await expect(slider).toBeEnabled();await expect(slider).toHaveValue('1');
    const speed=process.env.TEST_QWEN_SPEED??'1.3';
    await slider.fill(speed);await expect(slider).toHaveValue(speed);
    await page.keyboard.press('Escape');
    await page.getByLabel('Ask the assistant',{exact:true}).fill('Read the appointment sentence.');
    const started=await page.evaluate(()=>performance.now());
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByRole('button',{name:'Play this answer aloud'}).last()).toBeEnabled({timeout:600_000});
    const records=await page.evaluate(()=>(window as unknown as {qwenCheck:{records:{at:number;duration:number;wallTime:number}[]}}).qwenCheck.records);
    const chunkPhrases=await page.evaluate(()=>(window as unknown as {qwenCheck:{chunkPhrases:number[]}}).qwenCheck.chunkPhrases);
    expect(records.length).toBeGreaterThan(0);expect(records.length).toBe(chunkPhrases.length);
    // A phrase never breaks; any wait for the next phrase falls on the sentence boundary between them.
    const gaps=records.slice(1).map((record,index)=>({gap:Math.max(0,record.at-records[index].at-records[index].duration),boundary:chunkPhrases[index+1]!==chunkPhrases[index]}));
    const inPhrase=Math.max(0,...gaps.filter(row=>!row.boundary).map(row=>row.gap));
    const pauses=gaps.filter(row=>row.boundary).map(row=>row.gap*1000);
    await testInfo.attach(voice.toLowerCase()+'-qwen',{body:JSON.stringify({info,firstAudioMs:records[0].wallTime-started,maxGapMs:inPhrase*1000,phrasePausesMs:pauses,phrases:new Set(chunkPhrases).size,seconds:records.reduce((sum,row)=>sum+row.duration,0),speechPosts,scope:'Real browser inference; mocked chat text; physical speakers unmeasured.'},null,2),contentType:'application/json'});
    expect(inPhrase).toBeLessThan(.04);
    expect(speechPosts).toEqual([]);
    await expect(page.getByRole('button',{name:'Send',exact:true})).toBeVisible({timeout:30000});
  }
});

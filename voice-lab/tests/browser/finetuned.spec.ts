import {test,expect} from '@playwright/test';
import {mockAnswer} from './helpers';

type Check={info:null|{provider:string;model:string;revision:string;cached:boolean;loadMs:number};records:{at:number;duration:number;wallTime:number}[];complete:{samples:number;rms:number}[]};

test('Madhan-tuned and Kavi-tuned download from Hugging Face and speak in the browser',async({page},testInfo)=>{
  test.skip(process.env.TEST_FINETUNED!=='1','Downloads about 1.9 GB per voice from Hugging Face.');
  test.setTimeout(3_600_000);
  page.setDefaultTimeout(30000);
  const speechPosts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST'&&/\/api\/(?:clone|tts)$/.test(new URL(request.url()).pathname))speechPosts.push(request.url());});
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',body:"self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test',sampleRate:24000,warmed:true}});"}));
  await mockAnswer(page,'My appointment is tomorrow morning at ten thirty.');
  await page.addInitScript(()=>{
    const state:Check={info:null,records:[],complete:[]};
    (window as unknown as {finetunedCheck:Check}).finetunedCheck=state;
    const OriginalWorker=window.Worker;
    window.Worker=class extends OriginalWorker{
      constructor(url:string|URL,options?:WorkerOptions){
        super(url,options);
        if(String(url).includes('finetuned.worker'))this.addEventListener('message',event=>{
          if(event.data?.type==='ready')state.info=event.data.info;
          if(event.data?.type==='complete'){const pcm=event.data.pcm as Float32Array;state.complete.push({samples:pcm.length,rms:Math.sqrt(pcm.reduce((sum,value)=>sum+value*value,0)/pcm.length)});}
        });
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
    await page.getByRole('button',{name:/Voice: Hugo/}).click();
    await page.getByRole('menuitemradio').filter({has:page.locator('.voice-option-name',{hasText:new RegExp('^'+voice+'$')})}).click();
    await expect(page.getByLabel('Ask the assistant',{exact:true})).toBeEnabled({timeout:2_400_000});
    const read=()=>page.evaluate(()=>(window as unknown as {finetunedCheck:Check}).finetunedCheck);
    const {info}=await read();
    expect(info?.model).toBe(`${voice} · fine-tuned Qwen3-TTS 0.6B (ONNX int4)`);
    await page.getByLabel('Ask the assistant',{exact:true}).fill('Read the appointment sentence.');
    const started=await page.evaluate(()=>performance.now());
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByRole('button',{name:'Play this answer aloud'}).last()).toBeEnabled({timeout:600_000});
    const {records,complete}=await read();
    expect(records.length).toBeGreaterThan(0);
    expect(complete.length).toBeGreaterThan(0);
    const seconds=complete.reduce((sum,row)=>sum+row.samples,0)/24000;
    await testInfo.attach(voice.toLowerCase(),{body:JSON.stringify({info,firstAudioMs:records[0].wallTime-started,seconds,complete,speechPosts,scope:'Real browser inference from Hugging Face; mocked chat text.'},null,2),contentType:'application/json'});
    // A nine-word sentence; the near-silence stop keeps a missed end token from running to the frame budget.
    expect(seconds).toBeGreaterThan(1.5);
    expect(seconds).toBeLessThan(9);
    expect(Math.min(...complete.map(row=>row.rms))).toBeGreaterThan(.01);
    expect(speechPosts).toEqual([]);
    await expect(page.getByRole('button',{name:'Send',exact:true})).toBeVisible({timeout:30000});
  }
});

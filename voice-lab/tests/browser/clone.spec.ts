import {test,expect} from '@playwright/test';
import {ask,mockAnswer,waitForRecording,waitForVoice} from './helpers';

test('native cloned voice plays progressive PCM once and keeps natural pace',async({page},testInfo)=>{
  test.skip(process.env.TEST_CLONE!=='1','Requires the accepted native clone service on the SSH host.');
  await page.route('**/api/tts',route=>route.fulfill({json:{mode:'browser'}}));
  await page.route('**/engine/tts.worker.js',route=>route.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:"self.onmessage=()=>self.postMessage({type:'ready',info:{model:'test',sampleRate:24000,warmed:true}});"}));
  await page.addInitScript(()=>{
    const records:{at:number;duration:number;scheduledAt:number;playbackAt:number;samples:number;gap:number}[]=[];
    const pcm:Float32Array[]=[],blobs:Blob[]=[];
    (window as unknown as {clonePcm:Float32Array[];cloneBlobs:Blob[]}).clonePcm=pcm;
    (window as unknown as {cloneBlobs:Blob[]}).cloneBlobs=blobs;
    const createObjectURL=URL.createObjectURL.bind(URL);
    URL.createObjectURL=function(blob){if(blob instanceof Blob&&blob.type==='audio/wav')blobs.push(blob);return createObjectURL(blob);};
    (window as unknown as {clonePlayback:typeof records}).clonePlayback=records;
    const original=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(){
      const source=original.call(this),context=source.context,start=source.start.bind(source);
      source.start=function(at=0){
        const previous=records.at(-1);
        pcm.push(source.buffer!.getChannelData(0).slice());
        records.push({at,duration:source.buffer!.duration,scheduledAt:performance.now(),playbackAt:performance.now()+Math.max(0,at-context.currentTime)*1000,samples:source.buffer!.length,gap:previous?Math.max(0,at-previous.at-previous.duration):0});
        start(at);
      };
      return source;
    };
  });
  const answer=process.env.TEST_CLONE_TEXT??'Before we leave the house, please check that every window is closed. I have put the tickets beside the front door, and we still have plenty of time to reach the station. There is no need to rush, so we can walk at a comfortable pace.';
  await mockAnswer(page,answer);await page.goto('/');
  await page.getByRole('button',{name:/Voice: Hugo/}).click();
  await page.getByRole('menuitemradio',{name:/Madhan/}).click();await waitForVoice(page);
  await page.getByRole('button',{name:'Speech settings'}).click();
  await expect(page.getByLabel('Natural pace',{exact:true})).toBeDisabled();
  await page.getByLabel('Sample rate',{exact:true}).selectOption('24000');
  await page.keyboard.press('Escape');
  const started=await page.evaluate(()=>performance.now());
  await ask(page);await waitForRecording(page);
  const records=await page.evaluate(()=>(window as unknown as {clonePlayback:{at:number;duration:number;scheduledAt:number;playbackAt:number;samples:number;gap:number}[]}).clonePlayback);
  expect(records.length).toBeGreaterThan(1);
  const gaps=records.slice(1).filter(record=>record.gap>.04);
  const report={firstAudioScheduledMs:records[0].playbackAt-started,scheduledSamples:records.reduce((sum,row)=>sum+row.samples,0),gaps,records,scope:'Headless Web Audio scheduling; physical audio output and device latency unmeasured.'};
  const recording=await page.evaluate(async()=>{
    const state=window as unknown as {cloneBlobs:Blob[];clonePcm:Float32Array[]};
    const blob=state.cloneBlobs.at(-1)!;const bytes=await blob.arrayBuffer(),view=new DataView(bytes);
    if(view.getUint16(20,true)!==3||view.getUint32(24,true)!==24000)throw new Error('Expected native float WAV.');
    let offset=44,mismatches=0;
    for(const chunk of state.clonePcm)for(const bits of new Uint32Array(chunk.buffer)){
      if(offset+4>bytes.byteLength||view.getUint32(offset,true)!==bits)mismatches++;
      offset+=4;
    }
    const base64=await new Promise<string>(resolve=>{const reader=new FileReader();reader.onload=()=>resolve((reader.result as string).split(',')[1]);reader.readAsDataURL(blob);});
    return {samples:(bytes.byteLength-44)/4,mismatches,base64};
  });
  await testInfo.attach('clone-playback',{body:JSON.stringify(report,null,2),contentType:'application/json'});
  await testInfo.attach('cloned-voice.wav',{body:Buffer.from(recording.base64,'base64'),contentType:'audio/wav'});
  expect(recording.samples).toBe(report.scheduledSamples);expect(recording.mismatches).toBe(0);
  await expect(page.getByRole('alert').filter({hasText:/\S/})).toHaveCount(0);
  expect(report.firstAudioScheduledMs).toBeLessThan(10000);
  // Retain gaps in the report even when this continuity gate fails.
  expect(gaps).toEqual([]);
});

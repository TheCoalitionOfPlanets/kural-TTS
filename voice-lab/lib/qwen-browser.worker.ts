import {LatestJobQueue} from './latest-job';
import {readLimitedBody} from './http-body';
import type {GenerateRequest, WorkerReply} from './types';
import {qwenModelUrl,qwenVoice} from './qwen-source.mjs';
import {TimeStretch} from './time-stretch';
import {qwenThreads} from './runtime';

type Runtime = {
  start(request: string, reference: Float32Array): string;
  step(): string;
  speech(): Float32Array;
  cancel(): void;
};
type Started = {glue: {Runtime: new (manifest: string) => Runtime; sample_rate(): number}; threads: number};
type Progress = {done: number; total: number; cache: number};
type Loader = {
  startRuntime(options: {distUrl: URL; glueName: string; threads: number}): Promise<Started>;
  loadParts(options: {runtime: Runtime; manifest: unknown; baseUrl: URL; cacheName: string; onProgress(p: Progress): void}): Promise<Progress>;
  describe(error: unknown, glue?: Started['glue']): string;
};

const scope = self as unknown as {postMessage(data: WorkerReply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null};
const sampleRate = 24000, maxFrames = 384;
let ready: ReturnType<typeof initialize> | undefined;
// The request being stretched, so the page can ease its pace mid-sentence.
let stretching: {job: string; stretch: TimeStretch} | undefined;

async function initialize(key: unknown, modelBaseUrl?: string) {
  const voice = qwenVoice(key);
  if(!voice)throw new Error('Unknown browser voice.');
  const start = performance.now(), message = `Loading ${voice.label}…`;
  scope.postMessage({type: 'loading', progress: 1, message});
  const root = new URL('/qwen-browser/', self.location.origin);
  // Hosted builds load the pinned bundle from Hugging Face; `npm run qwen:setup -- --local` stages it here.
  const baseUrl = modelBaseUrl===qwenModelUrl(voice)?new URL(modelBaseUrl):new URL(`model/${key}/`, root), distUrl = new URL('dist/', root);
  const referenceUrl = new URL(`/api/clone?reference=1&voice=${key}`, root);
  const [loader, manifest, profileText] = await Promise.all([
    import(new URL('host/loader.js', distUrl).href) as Promise<Loader>,
    getText(new URL('manifest.json', baseUrl), 200_000),
    getText(referenceUrl, 2_600_000),
  ]);
  const {transcript, pcm} = JSON.parse(profileText) as {transcript: string; pcm: string};
  if(typeof transcript !== 'string' || !transcript.trim() || typeof pcm !== 'string')throw new Error('Invalid browser voice profile.');
  const bytes = Uint8Array.from(atob(pcm), byte => byte.charCodeAt(0));
  if(bytes.length % 4 || bytes.length < sampleRate * 3 * 4 || bytes.length > sampleRate * 20 * 4)throw new Error('Invalid browser voice recording.');
  const reference = new Float32Array(bytes.buffer);
  const {glue, threads} = await loader.startRuntime({
    distUrl, glueName: 'qwen3_tts_runtime', threads: qwenThreads(navigator.hardwareConcurrency),
  });
  if(glue.sample_rate() !== sampleRate)throw new Error('Unexpected Qwen audio format.');
  const runtime = new glue.Runtime(manifest);
  let reported = 0;
  const progress = await loader.loadParts({
    runtime, manifest: JSON.parse(manifest), baseUrl, cacheName: 'kural-qwen-q7',
    onProgress({done,total}) {
      const percent = Math.max(1, Math.min(99, Math.floor(100 * done / total)));
      if(percent === reported)return;
      reported = percent;
      scope.postMessage({type:'loading',progress:percent,message});
    },
  });
  scope.postMessage({type:'loading',progress:99,message});
  const timing = warmUp(runtime, reference, transcript);
  scope.postMessage({type:'ready',info:{
    model:`${voice.label} · fine-tuned Qwen3-TTS 0.6B Q7`, revision:voice.model.revision,
    provider:'WebAssembly CPU', threads, sampleRate, loadMs:performance.now()-start,
    cached:progress.cache===progress.total, warmed:true, streaming:true, naturalPaceOnly:false, timing,
  }});
  return {runtime, reference, transcript, describe: (error: unknown) => loader.describe(error,glue)};
}

/** One short request before the first answer: the WebAssembly code reaches its optimized tier, and this device's
 * prefill (time to the first 0.4 s chunk) and steady speed are measured as the page measures them. */
function warmUp(runtime: Runtime, reference: Float32Array, transcript: string) {
  const start = performance.now();
  let first = 0, made = 0, steady = 0;
  runtime.start(JSON.stringify({text:'Hello, this is a short warm up.', language:'english', reference_text:transcript, seed:42, max_frames:48}), reference);
  for(let step = 0; step < 256; step++){
    const done = (JSON.parse(runtime.step()) as {done:boolean}).done, samples = runtime.speech().length;
    if(first)steady += samples;
    else if((made += samples) >= 9600)first = performance.now();
    if(done)return {prefillMs:first ? first - start : performance.now() - start, ms:first ? performance.now() - first : 0, natural:steady / sampleRate};
  }
  runtime.cancel();
  return undefined;
}

async function getText(url: URL, limit: number) {
  const response = await fetch(url, {signal: AbortSignal.timeout(20_000)});
  if(!response.ok)throw new Error('The Qwen browser assets or voice profile could not load.');
  return new TextDecoder().decode(await readLimitedBody(response,limit));
}

const jobs = new LatestJobQueue<GenerateRequest>(async (request,isCurrent) => {
  if(!ready)throw new Error('The Qwen browser voice is not loaded.');
  const {runtime, reference, transcript, describe} = await ready;
  if(!isCurrent())return;
  // The model has no speed control; the stretch changes speaking speed after generation, keeping pitch.
  const stretch = new TimeStretch(request.speed);
  stretching = {job: request.job, stretch};
  // Sized for the slowest pace the page may ease to mid-sentence.
  const full = new Float32Array(Math.ceil(maxFrames * 1920 / .5) + 1920);
  let length = 0, sent = 0, index = 0, peak = 0;
  const sendChunk = () => {
    const chunk = full.slice(sent,length);
    if(!chunk.length)return;
    sent = length;
    scope.postMessage({type:'chunk',job:request.job,chunk,index:index++,count:0},[chunk.buffer]);
  };
  try {
    runtime.start(JSON.stringify({text:request.text, language:'english', reference_text:transcript, seed:42, max_frames:maxFrames}),reference);
    for(let step = 0; step < 1024; step++){
      if(!isCurrent()){runtime.cancel();return;}
      const progress = JSON.parse(runtime.step()) as {frames:number; done:boolean};
      const generated = runtime.speech();
      for(const sample of generated){
        if(!Number.isFinite(sample)||Math.abs(sample)>=1)throw new Error('Qwen returned invalid audio.');
        peak = Math.max(peak, Math.abs(sample));
      }
      const samples = stretch.push(generated, progress.done);
      if(samples.length+length>full.length)throw new Error('Qwen exceeded the audio limit.');
      full.set(samples,length);
      length += samples.length;
      if(progress.done){
        if(peak<.001||progress.frames>=maxFrames)throw new Error('Qwen did not finish the speech.');
        sendChunk();
        const pcm = full.slice(0,length);
        scope.postMessage({type:'complete',job:request.job,pcm},[pcm.buffer]);
        return;
      }
      if(length-sent>=9600)sendChunk();
      if(step%4===3)await new Promise(resolve=>setTimeout(resolve,0));
    }
    throw new Error('Qwen exceeded the generation limit.');
  }catch(error){
    runtime.cancel();
    throw new Error(describe(error));
  }
},(error,request)=>scope.postMessage({type:'error',job:request.job,message:error instanceof Error?error.message:'Browser speech failed.'}));

scope.onmessage = ({data}) => {
  if(data.type==='load'){
    ready ??= initialize(data.voice,data.modelBaseUrl);
    void ready.catch(error=>scope.postMessage({type:'error',message:error instanceof Error?error.message:'The Qwen browser voice could not load.'}));
  }else if(data.type==='generate')jobs.submit(data);
  else if(data.type==='cancel')jobs.cancel(data.job);
  else if(data.type==='tempo'&&stretching?.job===data.job&&data.speed>=.5&&data.speed<=2)stretching?.stretch.setSpeed(data.speed);
};

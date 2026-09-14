// Measure complete worker synthesis, without replay caching or audio playback.
import { chromium } from '@playwright/test';
import { parseArgs } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { median } from './statistics.mjs';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://localhost:3000' },
  backend: { type: 'string', default: 'browser' },
  output: { type: 'string', default: 'outputs/benchmarks/voices' },
  repeats: { type: 'string', default: '5' },
  seed: { type: 'string', default: '20260909' },
  threads: { type: 'string' },
  voices: { type: 'string' },
  sentence: { type: 'string' },
  speed: { type: 'string', default: '1' },
  'compare-speed': { type: 'string' },
  'model-dir': { type: 'string' },
  profile: { type: 'boolean', default: false },
  audio: { type: 'boolean', default: false },
  model: { type: 'string' },
  'no-spinning': { type: 'boolean', default: false },
  'enforce-gate': { type: 'boolean', default: false },
} });
const repeats = Number(values.repeats);
const speeds = [Number(values.speed)];
if(values['compare-speed'] !== undefined)speeds.push(Number(values['compare-speed']));
if(speeds.some(speed=>!Number.isFinite(speed)||speed<.5||speed>2)||new Set(speeds).size!==speeds.length)throw new Error('Use distinct speeds between 0.5 and 2.');
if(!['browser','native'].includes(values.backend))throw new Error('Use browser or native backend.');
const native=values.backend==='native';
if(native&&(values.model||values['model-dir']||values['no-spinning']))throw new Error('Configure model and spinning on the native service before benchmarking.');
if(values.model&&values['model-dir'])throw new Error('Choose a model override or pinned model directory, not both.');
const workerPath=native?'/engine/native.worker.js':'/engine/tts.worker.js';
const seed = Number(values.seed);
const threads = values.threads === undefined ? undefined : Number(values.threads);
if (threads !== undefined && (!Number.isInteger(threads) || threads < 1 || threads > 8)) throw new Error('Use 1 to 8 threads.');
if (!Number.isInteger(repeats) || repeats < 3 || repeats > 20) throw new Error('Use 3 to 20 repeats.');
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Seed must be an unsigned 32-bit integer.');
const origin = new URL(values.url).origin;
const output = resolve(values.output);
await mkdir(output, { recursive: true });
const sentence = values.sentence ?? 'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.';
const allVoices = ['Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo'];
const voices = values.voices?.split(',') ?? allVoices;
if (!voices.length || new Set(voices).size !== voices.length || voices.some(voice => !allVoices.includes(voice))) throw new Error('Select unique available voices.');
let randomState = seed;
function shuffle(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
    const j = Math.floor(randomState / 4294967296 * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
const memorySample = () => ({ freeBytes: os.freemem(), sampledAt: new Date().toISOString() });
const result = {
  schemaVersion: 3,
  startedAt: new Date().toISOString(),
  sourceUrl: origin,
  backend:values.backend,
  sentence,
  voices,
  repeats,
  seed,
  speed: speeds[0],
  speeds,
  warmupsPerVoice: speeds.length,
  warmupsPerVoiceAndSpeed: 1,
  requestedThreads: threads ?? (native?'service configuration':'default'),
  profiling: values.profile,
  requestedAllowSpinning: native?'service configuration':!values['no-spinning'],
  methodology: {
    pipeline: native?'Browser native worker -> same-origin API proxy -> persistent native CPU service -> complete decoded PCM. No WebGPU.':'Worker served by sourceUrl, identified by SHA256; requested CPU threads recorded separately. No WebGPU.',
    firstMs: 'Request postMessage to first processed PCM chunk received on the page.',
    totalMs: 'Request postMessage to complete joined PCM received on the page.',
    excluded: ['Model download and initialization', 'Session and per-voice warmups', 'Audio playback and device latency', 'WAV encoding', 'Post-timing audio validation'],
    order: 'Shuffled voices each round. Each voice is tested at all requested speeds consecutively; speed order alternates across voices and rounds. Each voice/speed pair receives one excluded warmup.',
    concurrency: 'One resident worker and ONNX session; one request at a time; no UI worker or live playback.',
    networking: native?'Networking remains enabled; includes HTTP transport through the supplied frontend URL.':'Browser networking disabled after engine initialization.',
    interpretation: 'Repeated runs of one sentence describe this device/run; not a general voice ranking or naturalness score. RTF depends on voice duration.',
  },
  environment: {
    platform: os.platform(), release: os.release(), architecture: os.arch(),
    cpu: os.cpus()[0]?.model, logicalProcessors: os.cpus().length,
    totalMemoryBytes: os.totalmem(), node: process.version,
    memoryAtStart: memorySample(),
  },
  warmups: [],
  rounds: [],
  trials: [],
};
const checkpoint = () => writeFile(resolve(output, 'benchmark.json'), JSON.stringify(result, null, 2) + '\n');
const summarize = () => voices.flatMap(voice => speeds.map(speed => {
  const trials = result.trials.filter(trial => trial.voice === voice && trial.speed === speed);
  if (!trials.length) return {voice,speed,trials:0};
  const totals = trials.map(trial => trial.totalMs).sort((a,b)=>a-b);
  return {voice,speed,trials:trials.length,
    firstMs:median(trials.map(trial=>trial.firstMs)),totalMs:median(totals),
    totalMinMs:totals[0],totalMaxMs:totals.at(-1),totalP95Ms:totals[Math.ceil(totals.length*0.95)-1],
    durationSeconds:median(trials.map(trial=>trial.durationSeconds)),rtf:median(trials.map(trial=>trial.rtf)),
    chunkCounts:[...new Set(trials.map(trial=>trial.chunkCount))],
  };
}));
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  if(values['model-dir']){
    result.modelFixtures=[];
    const expected={
      'kitten_tts_nano_v0_8.onnx':'320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e',
      'voices.npz':'8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
    };
    for(const [filename,expectedHash] of Object.entries(expected)){
      const bytes=await readFile(resolve(values['model-dir'],filename));
      const sha256=createHash('sha256').update(bytes).digest('hex');
      if(sha256!==expectedHash)throw new Error('Pinned model fixture hash mismatch: '+filename);
      result.modelFixtures.push({filename,sha256,bytes:bytes.length});
      await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/'+filename,route=>route.fulfill({
        contentType:'application/octet-stream',body:bytes,headers:{'Access-Control-Allow-Origin':origin},
      }));
    }
  }
  if (values.model) {
    const modelBytes = await readFile(resolve(values.model));
    result.modelOverride = { file: values.model, sha256: createHash('sha256').update(modelBytes).digest('hex'), bytes: modelBytes.length };
    await context.route('https://huggingface.co/KittenML/kitten-tts-nano-0.8/resolve/7a1db645b1f3ab9420761d87428e042b9cec3f26/kitten_tts_nano_v0_8.onnx', route => route.fulfill({
      contentType: 'application/octet-stream', body: modelBytes,
      headers: { 'Access-Control-Allow-Origin': origin },
    }));
  }
  const page = await context.newPage();
  const rootResponse = await context.request.get(origin);
  const rootHeaders = rootResponse.headers();
  const isolationHeaders = Object.fromEntries(['cross-origin-opener-policy', 'cross-origin-embedder-policy']
    .filter(name => rootHeaders[name]).map(name => [name, rootHeaders[name]]));
  result.environment.isolationHeaders = isolationHeaders;
  await page.route('**/__voice_benchmark', route => route.fulfill({
    headers: isolationHeaders,
    contentType: 'text/html', body: '<!doctype html><title>Kural voice benchmark</title>',
  }));
  await page.goto(origin + '/__voice_benchmark');
  const workerResponse = await context.request.get(origin + workerPath);
  if (!workerResponse.ok()) throw new Error('Production worker download failed: ' + workerResponse.status());
  const workerBytes = await workerResponse.body();
  result.workerSha256 = createHash('sha256').update(workerBytes).digest('hex');
  result.environment.browser = await browser.version();
  result.environment.browserPage = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemoryGiB: navigator.deviceMemory ?? null,
    crossOriginIsolated,
  }));
  console.log('Loading production worker', result.workerSha256);
  result.engine = await page.evaluate(async ({threads,allowSpinning,workerPath}) => {
    const worker = new Worker(workerPath, { type: 'module' });
    window.benchmarkWorker = worker;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Engine load timed out')), 300000);
      worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(timer); resolve(data.info); }
        if (data.type === 'error') { clearTimeout(timer); reject(new Error(data.message)); }
      };
      worker.postMessage({ type: 'load', threads, allowSpinning });
    });
  }, {threads,allowSpinning:!values['no-spinning'],workerPath});
  if (threads !== undefined && result.engine.threads !== threads) throw new Error(`Requested ${threads} threads, engine selected ${result.engine.threads}.`);
  console.log('Ready', JSON.stringify(result.engine));
  if(!native)await context.setOffline(true);
  async function measure(voice, speed, captureAudio = false) {
    return await page.evaluate(async ({ voice, speed, text, profile, captureAudio }) => {
      const worker = window.benchmarkWorker;
      const job = crypto.randomUUID();
      return await new Promise((resolve, reject) => {
        let firstMs = null;
        const chunks = [];
        const timer = setTimeout(() => reject(new Error('Voice synthesis timed out: ' + voice)), 180000);
        let started;
        worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
        worker.onmessage = ({ data }) => {
          if (data.job !== job) return;
          if (data.type === 'error') { clearTimeout(timer); reject(new Error(data.message)); }
          if (data.type === 'chunk') {
            const readyMs = performance.now() - started;
            firstMs ??= readyMs;
            chunks.push({ readyMs, samples: data.chunk.length });
          }
          if (data.type === 'complete') {
            const totalMs = performance.now() - started;
            clearTimeout(timer);
            const pcm = data.pcm;
            let energy = 0, peak = 0;
            for (const sample of pcm) {
              if (!Number.isFinite(sample)) { reject(new Error('Non-finite audio: ' + voice)); return; }
              energy += sample * sample;
              peak = Math.max(peak, Math.abs(sample));
            }
            if (firstMs === null || pcm.length === 0 || peak < 0.001) {
              reject(new Error('No valid speech returned: ' + voice)); return;
            }
            const durationSeconds = pcm.length / 24000;
            let audioBase64;
            if (captureAudio) {
              const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
              const parts = [];
              for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
              audioBase64 = btoa(parts.join(''));
            }
            resolve({ voice, speed, firstMs, totalMs, durationSeconds, rtf: totalMs / (1000 * durationSeconds),
              chunkCount: chunks.length, chunks, samples: pcm.length, peak, rms: Math.sqrt(energy / pcm.length), timings: data.timings, audioBase64 });
          }
        };
        started = performance.now();
        worker.postMessage({ type: 'generate', job, text, voice, speed, measure: profile });
      });
    }, { voice, speed, text: sentence, profile: values.profile, captureAudio });
  }
  for (const voice of shuffle(voices)) {
    for(const speed of speeds){
    result.activeRequest = {kind:'warmup',voice,speed};
    const warmup = await measure(voice, speed, values.audio);
    if (warmup.audioBase64) {
      const audio = Buffer.from(warmup.audioBase64, 'base64');
      warmup.audioFile = speeds.length===1?`${voice}.f32`:`${voice}-${speed}x.f32`;
      await writeFile(resolve(output, warmup.audioFile), audio);
      warmup.audioSha256 = createHash('sha256').update(audio).digest('hex');
      delete warmup.audioBase64;
    }
    result.warmups.push(warmup);
    delete result.activeRequest;
    console.log('Warmup', voice, speed+'x', Math.round(warmup.totalMs) + ' ms');
    await checkpoint();
    }
  }
  for (let round = 1; round <= repeats; round++) {
    const order = shuffle(voices);
    const requests=order.flatMap(voice=>{
      const speedOrder=(round+voices.indexOf(voice))%2?[...speeds]:[...speeds].reverse();
      return speedOrder.map(speed=>({voice,speed}));
    });
    result.rounds.push({ round, order, requests });
    for (const {voice,speed} of requests) {
      result.activeRequest = {kind:'measured',round,voice,speed};
      const trial = await measure(voice,speed);
      result.trials.push({ round, ...trial, memoryAfter: memorySample() });
      delete result.activeRequest;
      console.log('Trial', round, voice, speed+'x', JSON.stringify({ firstMs: Math.round(trial.firstMs), totalMs: Math.round(trial.totalMs), durationSeconds: trial.durationSeconds }));
      await checkpoint();
    }
  }
  result.summary = summarize();
  result.finishedAt = new Date().toISOString();
  result.latencyGate = {
    targetTotalMs: 2000,
    allEightVoices: voices.length === allVoices.length,
    minimumTrialsPerVoice: 5,
    measuredFailures: result.trials.filter(trial => trial.totalMs >= 2000).length,
    passed: voices.length === allVoices.length && repeats >= 5 && result.trials.every(trial => trial.totalMs < 2000),
    scope: 'Complete warmed PCM delivery only; cold start, playback and speech-quality acceptance are separate requirements.',
  };
  result.environment.memoryAtEnd = memorySample();
  result.status = 'complete';
  await checkpoint();
  console.log(JSON.stringify(result.summary, null, 2));
  console.log('Latency gate', JSON.stringify(result.latencyGate));
  if (values['enforce-gate'] && !result.latencyGate.passed) process.exitCode = 2;
} catch (error) {
  result.status = 'failed';
  result.finishedAt = new Date().toISOString();
  result.summary = summarize();
  result.summaryScope = 'Completed trials only; the activeRequest failed and is not included in timing medians.';
  result.latencyGate = {targetTotalMs:2000,passed:false,reason:'Benchmark did not complete successfully.'};
  result.error = error instanceof Error ? error.message : String(error);
  await checkpoint();
  throw error;
} finally {
  await browser.close();
}

// Measure the unmodified production worker with one sentence and every voice.
import { chromium } from '@playwright/test';
import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { median } from '../lib/audio.ts';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://localhost:3000' },
  output: { type: 'string', default: 'test-results/voices' },
  repeats: { type: 'string', default: '5' },
  seed: { type: 'string', default: '20260909' },
} });
const repeats = Number(values.repeats);
const seed = Number(values.seed);
if (!Number.isInteger(repeats) || repeats < 3 || repeats > 20) throw new Error('Use 3 to 20 repeats.');
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Seed must be an unsigned 32-bit integer.');
const origin = new URL(values.url).origin;
const output = resolve(values.output);
await mkdir(output, { recursive: true });
const sentence = 'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.';
const voices = ['Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo'];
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
  schemaVersion: 1,
  startedAt: new Date().toISOString(),
  sourceUrl: origin,
  sentence,
  voices,
  repeats,
  seed,
  speed: 1,
  warmupsPerVoice: 1,
  methodology: {
    pipeline: 'Unmodified current production worker; no original-pipeline or WebGPU comparison.',
    firstMs: 'Request postMessage to first processed PCM chunk received on the page.',
    totalMs: 'Request postMessage to complete joined PCM received on the page.',
    excluded: ['Model download and initialization', 'Session and per-voice warmups', 'Audio playback and device latency', 'WAV encoding', 'Post-timing audio validation'],
    order: 'One shuffled warmup round, then shuffled voice order within each measured round, using a seeded PRNG.',
    concurrency: 'One resident worker and ONNX session; one request at a time; no UI worker or live playback.',
    networking: 'Browser networking disabled after engine initialization.',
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
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route('**/__voice_benchmark', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Kural voice benchmark</title>',
  }));
  await page.goto(origin + '/__voice_benchmark');
  const workerResponse = await context.request.get(origin + '/engine/tts.worker.js');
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
  result.engine = await page.evaluate(async () => {
    const worker = new Worker('/engine/tts.worker.js', { type: 'module' });
    window.benchmarkWorker = worker;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Engine load timed out')), 300000);
      worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(timer); resolve(data.info); }
        if (data.type === 'error') { clearTimeout(timer); reject(new Error(data.message)); }
      };
      worker.postMessage({ type: 'load' });
    });
  });
  console.log('Ready', JSON.stringify(result.engine));
  await context.setOffline(true);
  async function measure(voice) {
    return await page.evaluate(async ({ voice, text }) => {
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
            resolve({ voice, firstMs, totalMs, durationSeconds, rtf: totalMs / (1000 * durationSeconds),
              chunkCount: chunks.length, chunks, samples: pcm.length, peak, rms: Math.sqrt(energy / pcm.length) });
          }
        };
        started = performance.now();
        worker.postMessage({ type: 'generate', job, text, voice, speed: 1 });
      });
    }, { voice, text: sentence });
  }
  for (const voice of shuffle(voices)) {
    const warmup = await measure(voice);
    result.warmups.push(warmup);
    console.log('Warmup', voice, Math.round(warmup.totalMs) + ' ms');
    await checkpoint();
  }
  for (let round = 1; round <= repeats; round++) {
    const order = shuffle(voices);
    result.rounds.push({ round, order });
    for (const voice of order) {
      const trial = await measure(voice);
      result.trials.push({ round, ...trial, memoryAfter: memorySample() });
      console.log('Trial', round, voice, JSON.stringify({ firstMs: Math.round(trial.firstMs), totalMs: Math.round(trial.totalMs), durationSeconds: trial.durationSeconds }));
      await checkpoint();
    }
  }
  result.summary = voices.map(voice => {
    const trials = result.trials.filter(trial => trial.voice === voice);
    return { voice, trials: trials.length,
      firstMs: median(trials.map(trial => trial.firstMs)),
      totalMs: median(trials.map(trial => trial.totalMs)),
      totalMinMs: Math.min(...trials.map(trial => trial.totalMs)),
      totalMaxMs: Math.max(...trials.map(trial => trial.totalMs)),
      durationSeconds: median(trials.map(trial => trial.durationSeconds)),
      rtf: median(trials.map(trial => trial.rtf)),
      chunkCounts: [...new Set(trials.map(trial => trial.chunkCount))],
    };
  });
  result.finishedAt = new Date().toISOString();
  result.environment.memoryAtEnd = memorySample();
  result.status = 'complete';
  await checkpoint();
  console.log(JSON.stringify(result.summary, null, 2));
} catch (error) {
  result.status = 'failed';
  result.error = error instanceof Error ? error.message : String(error);
  await checkpoint();
  throw error;
} finally {
  await browser.close();
}

import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {wav} from '../lib/audio.ts';
import {median} from './statistics.mjs';

const root=resolve(process.argv[2]??'../benchmark-results/webgpu-20260909');
const data=JSON.parse(await readFile(resolve(root,'paired','benchmark.json'),'utf8'));
const checks=JSON.parse(await readFile(resolve(root,'fallback-r3','benchmark.json'),'utf8'));
const proof=JSON.parse(await readFile(resolve(root,'gpu-dispatch-proof-final','benchmark.json'),'utf8'));
const rows=[];
for(const scenario of data.cases??[])for(const voice of scenario.voices){
  const selected=provider=>data.trials.filter(t=>t.scenario===scenario.name&&t.voice===voice&&t.provider===provider);
  const cpu=selected('cpu'),gpu=selected('gpu');
  const cm=cpu.length?median(cpu.map(t=>t.totalMs)):null,gm=gpu.length?median(gpu.map(t=>t.totalMs)):null;
  rows.push({scenario:scenario.name,voice,cpuTrials:cpu.length,gpuTrials:gpu.length,cpuMs:cm,gpuMs:gm,speedup:cm&&gm?cm/gm:null,reductionPercent:cm&&gm?(1-gm/cm)*100:null,
    cpuFirstMs:cpu.length?median(cpu.map(t=>t.firstMs)):null,gpuFirstMs:gpu.length?median(gpu.map(t=>t.firstMs)):null,
    cpuMinMs:cpu.length?Math.min(...cpu.map(t=>t.totalMs)):null,cpuMaxMs:cpu.length?Math.max(...cpu.map(t=>t.totalMs)):null,
    gpuMinMs:gpu.length?Math.min(...gpu.map(t=>t.totalMs)):null,gpuMaxMs:gpu.length?Math.max(...gpu.map(t=>t.totalMs)):null,
    cpuAudioSeconds:cpu.length?median(cpu.map(t=>t.durationSeconds)):null,gpuAudioSeconds:gpu.length?median(gpu.map(t=>t.durationSeconds)):null,
    cpuRtf:cpu.length?median(cpu.map(t=>t.rtf)):null,gpuRtf:gpu.length?median(gpu.map(t=>t.rtf)):null,
  });
}
const audio=[];
for(const row of rows){
  const pair=data.warmups.filter(t=>t.scenario===row.scenario&&t.voice===row.voice);
  const a=pair.find(t=>t.provider==='cpu'),b=pair.find(t=>t.provider==='gpu');if(!a||!b)continue;
  const cpu=await readFile(resolve(root,'paired',a.audioFile)),gpu=await readFile(resolve(root,'paired',b.audioFile));
  for(const [trial,bytes] of [[a,cpu],[b,gpu]]){const pcm=new Float32Array(bytes.length/4);for(let i=0;i<pcm.length;i++)pcm[i]=bytes.readFloatLE(i*4);await writeFile(resolve(root,'paired',trial.audioFile.replace('.f32','.wav')),Buffer.from(wav(pcm)));}
  let errorEnergy=0,signalEnergy=0,maxAbsDifference=0;
  for(let i=0;i<Math.min(cpu.length,gpu.length);i+=4){const x=cpu.readFloatLE(i),y=gpu.readFloatLE(i);errorEnergy+=(x-y)**2;signalEnergy+=x*x;maxAbsDifference=Math.max(maxAbsDifference,Math.abs(x-y));}
  audio.push({scenario:row.scenario,voice:row.voice,cpuSamples:cpu.length/4,gpuSamples:gpu.length/4,sameLength:cpu.length===gpu.length,maxAbsDifference,
    snrDbForMatchingLengths:cpu.length===gpu.length&&errorEnergy>0?10*Math.log10(signalEnergy/errorEnergy):null,
    note:'One CPU/GPU warmup pair; numerical agreement is not a perceptual quality measure.'});
}
await writeFile(resolve(root,'summary.json'),JSON.stringify({status:data.status,rows,audio},null,2)+'\n');
const keys=Object.keys(rows[0]??{});await writeFile(resolve(root,'comparison.csv'),[keys.join(','),...rows.map(row=>keys.map(key=>row[key]??'').join(','))].join('\n')+'\n');
const ms=n=>n==null?'Not measured':(n/1000).toFixed(3)+' s';
const number=(n,suffix='')=>n==null?'Not measured':n.toFixed(2)+suffix;
const table=(items,first=false)=>[
  first?'| Text | Voice | CPU first PCM | GPU first PCM | CPU total | GPU total |':'| Voice | CPU median | GPU median | Speedup | Less generation time | Trials CPU/GPU |',
  '|---|---:|---:|---:|---:|---:|',
  ...items.map(r=>first?`| ${r.scenario} | ${r.voice} | ${ms(r.cpuFirstMs)} | ${ms(r.gpuFirstMs)} | ${ms(r.cpuMs)} | ${ms(r.gpuMs)} |`:`| ${r.voice} | ${ms(r.cpuMs)} | ${ms(r.gpuMs)} | ${number(r.speedup,'x')} | ${number(r.reductionPercent,'%')} | ${r.cpuTrials}/${r.gpuTrials} |`),
].join('\n');
const proofGpu=proof.trials.find(t=>t.provider==='gpu'),proofCpu=proof.trials.find(t=>t.provider==='cpu');
const text=`# Local WebGPU integration and benchmark — 9 September 2026

Status: **${data.status}**. These measurements were collected locally on the hardware below. Publishing the app does not make these results representative of every visitor's device.

## Implementation

The app has an opt-in **Use GPU acceleration (experimental)** control. CPU remains the default pending broader device and listening evaluation. Both workers run the original FP32 Nano model, identical voice embeddings, text preparation, phrase planning and audio shaping. WebGPU uses ORT 1.29.0's native WebGPU/Asyncify runtime with WASM for unsupported operators. The build copies matching Asyncify assets. Graph capture is disabled because input/output lengths vary and some operations use CPU.

Device creation is checked before native runtime initialization. The engine falls back to CPU on unavailable hardware, device creation errors, invalid GPU output or recoverable GPU execution/device-loss errors. Backend changes are reported to the UI. Benchmark runs disable whole-session fallback and record the actual provider.

## Test conditions

- CPU: ${data.environment.cpu}; RAM: ${(data.environment.totalMemoryBytes/1024**3).toFixed(2)} GiB usable; Windows 11 (kernel ${data.environment.os}).
- GPU: Intel Iris Xe integrated graphics, reported architecture ${data.engines.gpu?.gpu?.architecture??'unknown'}; hardware adapter, not software emulation.
- Installed Chrome ${data.environment.browser}, headless, hardware WebGPU; no unsafe GPU flags. One WASM inference thread for both paths.
- Public speed **1.2x**, the app's default, held equal across all voices/backends; 24 kHz output. These results are not directly comparable to earlier 1.0x benchmarks.
- Standard sentence: ${data.cases?.find(c=>c.name==='sentence')?.text??'Not recorded'}
- ${data.repeats} measured CPU/GPU pairs per voice on that sentence; three pairs each for short text and a paragraph with Jasper. One excluded warmup per voice/text/backend.
- Voices shuffled with seed 20260909; adjacent CPU/GPU order alternates across rounds. Two resident sessions, one request at a time. Network disabled after both workers initialize.
- Timings include model execution, CPU/GPU transfers, text preparation, shaping and delivery to the page. They exclude initialization, warmups, playback, WAV encoding and post-measurement validation. **First PCM is not first audible speech.**
- Other system activity was not controlled. These small samples describe this laptop/run; they do not establish a population p95 or a universal speedup.

## All eight voices

${table(rows.filter(r=>r.scenario==='sentence'))}

Speedup = CPU median / GPU median. Reduction = (1 − GPU median / CPU median) × 100.

## Text length and first output

${table(rows.filter(r=>r.voice==='Jasper'),true)}

## Timing variation and output length

| Text | Voice | CPU min–max | GPU min–max | CPU/GPU audio length | CPU/GPU RTF |
|---|---|---:|---:|---:|---:|
${rows.map(r=>`| ${r.scenario} | ${r.voice} | ${ms(r.cpuMinMs)}–${ms(r.cpuMaxMs)} | ${ms(r.gpuMinMs)}–${ms(r.gpuMaxMs)} | ${number(r.cpuAudioSeconds)}/${number(r.gpuAudioSeconds)} s | ${number(r.cpuRtf)}/${number(r.gpuRtf)} |`).join('\n')}

## Initialization and actual GPU execution

| Backend | Initialization including built-in warmup | Model cache hit |
|---|---:|---|
| CPU | ${ms(data.engines.cpu?.loadMs)} | ${data.engines.cpu?.cached} |
| GPU | ${ms(data.engines.gpu?.loadMs)} | ${data.engines.gpu?.cached} |

Initialization used local verified model fixtures, not internet downloads. GPU initializes first; CPU then sees a cached model. These are individual observations, not a fair cold-start speedup comparison. Shader preparation and initialization can make the first visit substantially slower than warmed requests.

A separate instrumented smoke test recorded ${proofGpu?.gpuAudit?.dispatches??'unknown'} cumulative GPU compute dispatches and ${proofGpu?.gpuAudit?.submissions??'unknown'} queue submissions through warmup and measured generation. CPU recorded ${proofCpu?.gpuAudit?.dispatches??'unknown'} dispatches. Instrumentation is disabled in the paired timing run. See [GPU execution proof](gpu-dispatch-proof-final/benchmark.json).

## Correctness and recovery

Completed measured requests: ${data.trials.length}; finite, non-silent audio: ${data.trials.filter(t=>t.valid).length}; unexpected backend changes: ${data.trials.filter(t=>t.backendChanges.length).length}.

| Recovery check | Result |
|---|---|
${checks.checks.map(c=>`| ${c.name} | ${c.passed?'Passed':'Failed'} |`).join('\n')}

Forced device loss was tested between requests. Backend recovery can take time; a driver/process hang cannot be assumed recoverable by the same worker. See [raw recovery checks](fallback-r3/benchmark.json).

CPU/GPU waveforms are not guaranteed to be bit-identical. Objective comparisons of one warmup pair are in [summary.json](summary.json), with matching WAV and Float32 PCM files under paired/. Finite samples, matching duration and waveform similarity do not establish equal naturalness or intelligibility. No blinded listening evaluation was performed. There is no guarantee that every voice or every request finishes within two seconds.

## Application validation

- 30 unit tests passed: [test output](validation/unit-tests.txt).
- Both production-browser UI tests passed: GPU generation, offline WAV export, switching back to CPU, and unavailable-GPU fallback: [browser output](validation/browser.txt).
- TypeScript passed after regenerating Next route types: [type generation](validation/typegen.txt), [compiler output](validation/typescript.txt).
- Lint passed with one existing anonymous-default-export warning in postcss.config.mjs: [lint output](validation/lint.txt).
- The production build passed: [build output](validation/build.txt).

The first UI test iteration incorrectly expected backend switching to fetch a fresh worker while networking was disabled. The final test verifies offline synthesis/export, restores networking, then verifies switching. An intervening attempt could not connect to a stopped preview server; the final run used the running production server. These test/setup failures are not included in latency measurements.

### Publication validation

Before publication, the checkout was updated to include the newer first-word live-streaming commit 3fbe6de. Its continuation handling was carried into the shared CPU/GPU engine. The 92 measurements above retain the original worker hashes and were not rerun or relabeled as measurements of the publication build. The model and ordinary completed-text preparation remain the same.

The combined version has separate [release validation and worker hashes](validation/release.json), [Vercel production build output](validation/release-build.txt), [unit tests](validation/release-unit-tests.txt), [GPU and live-streaming browser checks](validation/release-browser.txt), and a [CPU/GPU smoke check](release-smoke/benchmark.json). The smoke check confirms execution on the release workers; it is not included in the benchmark medians above.

## Reproduction

From voice-lab in PowerShell, with the pinned model cached under the repository:

\`\`\`powershell
npm.cmd run prebuild
node scripts/benchmark-webgpu.mjs --checks --output ../benchmark-results/webgpu-20260909/fallback-r3
node scripts/benchmark-webgpu.mjs --smoke --profile --output ../benchmark-results/webgpu-20260909/gpu-dispatch-proof-final
node scripts/benchmark-webgpu.mjs --repeats 5 --output ../benchmark-results/webgpu-20260909/paired
node scripts/summarize-webgpu.mjs ../benchmark-results/webgpu-20260909
\`\`\`

Use --model-dir for another cache location. The harness verifies both fixture hashes, records compiled worker hashes and serves only the local runtime assets. Use a new output directory to preserve an earlier run.

Raw results: [paired benchmark](paired/benchmark.json), [CSV table](comparison.csv), [derived summaries](summary.json). Initial development failures remain in smoke-profile/, smoke-profile-r2/, fallback-complete/ and fallback-r2/. They are excluded from final timing tables and were not silently overwritten.

## References

- [ONNX Runtime WebGPU setup](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html)
- [Runtime flags and matching assets](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)
- [Performance diagnosis](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html)
`;
await writeFile(resolve(root,'REPORT.md'),text);console.log(table(rows.filter(r=>r.scenario==='sentence')));

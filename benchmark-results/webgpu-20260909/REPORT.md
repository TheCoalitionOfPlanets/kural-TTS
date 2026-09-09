# Local WebGPU integration and benchmark — 9 September 2026

Status: **complete**. These measurements were collected locally on the hardware below. Publishing the app does not make these results representative of every visitor's device.

## Implementation

The app has an opt-in **Use GPU acceleration (experimental)** control. CPU remains the default pending broader device and listening evaluation. Both workers run the original FP32 Nano model, identical voice embeddings, text preparation, phrase planning and audio shaping. WebGPU uses ORT 1.29.0's native WebGPU/Asyncify runtime with WASM for unsupported operators. The build copies matching Asyncify assets. Graph capture is disabled because input/output lengths vary and some operations use CPU.

Device creation is checked before native runtime initialization. The engine falls back to CPU on unavailable hardware, device creation errors, invalid GPU output or recoverable GPU execution/device-loss errors. Backend changes are reported to the UI. Benchmark runs disable whole-session fallback and record the actual provider.

## Test conditions

- CPU: 13th Gen Intel(R) Core(TM) i5-1335U; RAM: 15.63 GiB usable; Windows 11 (kernel 10.0.26200).
- GPU: Intel Iris Xe integrated graphics, reported architecture gen-12lp; hardware adapter, not software emulation.
- Installed Chrome 152.0.7977.83, headless, hardware WebGPU; no unsafe GPU flags. One WASM inference thread for both paths.
- Public speed **1.2x**, the app's default, held equal across all voices/backends; 24 kHz output. These results are not directly comparable to earlier 1.0x benchmarks.
- Standard sentence: The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.
- 5 measured CPU/GPU pairs per voice on that sentence; three pairs each for short text and a paragraph with Jasper. One excluded warmup per voice/text/backend.
- Voices shuffled with seed 20260909; adjacent CPU/GPU order alternates across rounds. Two resident sessions, one request at a time. Network disabled after both workers initialize.
- Timings include model execution, CPU/GPU transfers, text preparation, shaping and delivery to the page. They exclude initialization, warmups, playback, WAV encoding and post-measurement validation. **First PCM is not first audible speech.**
- Other system activity was not controlled. These small samples describe this laptop/run; they do not establish a population p95 or a universal speedup.

## All eight voices

| Voice | CPU median | GPU median | Speedup | Less generation time | Trials CPU/GPU |
|---|---:|---:|---:|---:|---:|
| Bella | 6.265 s | 1.020 s | 6.14x | 83.72% | 5/5 |
| Jasper | 5.225 s | 0.921 s | 5.67x | 82.37% | 5/5 |
| Luna | 5.091 s | 0.881 s | 5.78x | 82.69% | 5/5 |
| Bruno | 5.412 s | 0.918 s | 5.90x | 83.05% | 5/5 |
| Rosie | 6.101 s | 0.958 s | 6.37x | 84.31% | 5/5 |
| Hugo | 4.809 s | 0.865 s | 5.56x | 82.01% | 5/5 |
| Kiki | 5.516 s | 0.884 s | 6.24x | 83.97% | 5/5 |
| Leo | 5.914 s | 0.968 s | 6.11x | 83.63% | 5/5 |

Speedup = CPU median / GPU median. Reduction = (1 − GPU median / CPU median) × 100.

## Text length and first output

| Text | Voice | CPU first PCM | GPU first PCM | CPU total | GPU total |
|---|---:|---:|---:|---:|---:|
| sentence | Jasper | 5.225 s | 0.921 s | 5.225 s | 0.921 s |
| short | Jasper | 1.728 s | 0.719 s | 1.728 s | 0.720 s |
| paragraph | Jasper | 3.782 s | 0.720 s | 12.630 s | 2.106 s |

## Timing variation and output length

| Text | Voice | CPU min–max | GPU min–max | CPU/GPU audio length | CPU/GPU RTF |
|---|---|---:|---:|---:|---:|
| sentence | Bella | 6.176 s–7.630 s | 0.955 s–1.141 s | 6.44/6.44 s | 0.97/0.16 |
| sentence | Jasper | 4.875 s–7.100 s | 0.882 s–0.987 s | 4.86/4.86 s | 1.08/0.19 |
| sentence | Luna | 5.043 s–7.499 s | 0.837 s–1.008 s | 4.97/4.97 s | 1.02/0.18 |
| sentence | Bruno | 5.385 s–7.281 s | 0.873 s–1.032 s | 5.30/5.30 s | 1.02/0.17 |
| sentence | Rosie | 5.851 s–8.168 s | 0.913 s–1.820 s | 5.66/5.66 s | 1.08/0.17 |
| sentence | Hugo | 4.359 s–6.763 s | 0.840 s–0.976 s | 4.58/4.58 s | 1.05/0.19 |
| sentence | Kiki | 4.961 s–7.159 s | 0.858 s–0.989 s | 5.13/5.13 s | 1.08/0.17 |
| sentence | Leo | 5.731 s–8.040 s | 0.947 s–1.832 s | 5.92/5.92 s | 1.00/0.16 |
| short | Jasper | 1.719 s–1.767 s | 0.320 s–0.797 s | 1.57/1.57 s | 1.10/0.46 |
| paragraph | Jasper | 12.518 s–12.929 s | 2.066 s–2.882 s | 12.72/12.72 s | 0.99/0.17 |

## Initialization and actual GPU execution

| Backend | Initialization including built-in warmup | Model cache hit |
|---|---:|---|
| CPU | 4.167 s | true |
| GPU | 14.822 s | false |

Initialization used local verified model fixtures, not internet downloads. GPU initializes first; CPU then sees a cached model. These are individual observations, not a fair cold-start speedup comparison. Shader preparation and initialization can make the first visit substantially slower than warmed requests.

A separate instrumented smoke test recorded 10041 cumulative GPU compute dispatches and 1301 queue submissions through warmup and measured generation. CPU recorded 0 dispatches. Instrumentation is disabled in the paired timing run. See [GPU execution proof](gpu-dispatch-proof-final/benchmark.json).

## Correctness and recovery

Completed measured requests: 92; finite, non-silent audio: 92; unexpected backend changes: 0.

| Recovery check | Result |
|---|---|
| WebGPU unavailable falls back and generates real audio | Passed |
| Strict GPU mode rejects missing GPU | Passed |
| GPU device creation failure falls back | Passed |
| GPU device loss recovers on CPU | Passed |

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

```powershell
npm.cmd run prebuild
node scripts/benchmark-webgpu.mjs --checks --output ../benchmark-results/webgpu-20260909/fallback-r3
node scripts/benchmark-webgpu.mjs --smoke --profile --output ../benchmark-results/webgpu-20260909/gpu-dispatch-proof-final
node scripts/benchmark-webgpu.mjs --repeats 5 --output ../benchmark-results/webgpu-20260909/paired
node scripts/summarize-webgpu.mjs ../benchmark-results/webgpu-20260909
```

Use --model-dir for another cache location. The harness verifies both fixture hashes, records compiled worker hashes and serves only the local runtime assets. Use a new output directory to preserve an earlier run.

Raw results: [paired benchmark](paired/benchmark.json), [CSV table](comparison.csv), [derived summaries](summary.json). Initial development failures remain in smoke-profile/, smoke-profile-r2/, fallback-complete/ and fallback-r2/. They are excluded from final timing tables and were not silently overwritten.

## References

- [ONNX Runtime WebGPU setup](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html)
- [Runtime flags and matching assets](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)
- [Performance diagnosis](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html)

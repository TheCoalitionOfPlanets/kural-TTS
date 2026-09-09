# CPU latency experiments - 9 September 2026

**Release gate: not met. These are local experiments, not a published sub-two-second release.** No WebGPU or inference service was added. This attempt did not publish a new deployment.

The target is complete warmed generation in less than **2,000 ms**, for all eight voices at public speed 1x on this sentence:

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.

Timing begins when the page posts the generation request and ends when it receives the complete joined PCM buffer. It excludes downloads, initialization, per-voice warmups, the Auto-play debounce, speaker playback and WAV export. Every measured request performs inference; the UI replay cache is bypassed. Networking is disabled after initialization.

## Final eight-voice production-build verification

The final test used the local Next.js production build, default one-thread FP32 inference, five measured attempts per voice and one excluded warmup per voice. Document and worker isolation were both verified. Initial loading, including the built-in warmup, took 18.07 seconds and is excluded below.

**39 measured requests completed; none finished within two seconds. Bella's fifth request timed out at 180 seconds.** This run failed both the latency target and successful completion of every request. The timeout is preserved and is not replaced by a rerun. The root cause of the timeout has not been established.

| Voice | Completed / attempted | Median completed total (ms) | Completed min-max (ms) | Median audio (s) | Timeout |
|---|---:|---:|---:|---:|---|
| Bella | 4 / 5 | 8,794 | 8,269-10,481 | 7.787 | 180 s |
| Jasper | 5 / 5 | 6,650 | 6,469-11,142 | 5.615 | None |
| Luna | 5 / 5 | 7,148 | 6,738-7,535 | 5.835 | None |
| Bruno | 5 / 5 | 7,194 | 7,102-9,554 | 6.330 | None |
| Rosie | 5 / 5 | 7,867 | 7,469-10,208 | 7.280 | None |
| Hugo | 5 / 5 | 6,083 | 5,832-8,450 | 4.985 | None |
| Kiki | 5 / 5 | 6,653 | 6,381-8,267 | 5.940 | None |
| Leo | 5 / 5 | 8,217 | 7,878-10,306 | 7.200 | None |

The medians and ranges above include completed requests only; the timeout remains a separate failure. Every completed request returned finite, non-silent PCM. Five attempts on one sentence and one device cannot establish a dependable population p95.

A separate fresh-worker diagnostic completed one excluded Bella warmup and three measured requests in **9.702, 9.960 and 11.266 seconds**. The timeout did not reproduce in those three requests, but no root-cause fix or latency success was established. These requests do not replace Bella's failed fifth attempt. [Fresh-worker diagnostic](bella-timeout-check.json).

[Unmodified raw run](all-voices-production.json) and [derived partial summaries, including the timeout](all-voices-analysis.json). Worker SHA-256: `ef23a54fdfca32d9ce595bb487de2b75c20b69d535c009e0f1d9896d5734b743`.

To reproduce against a local production build running on port 4319:

```powershell
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4319 --repeats 5 --profile --audio --output test-results/cpu-all-voices-final
```

## Screening

One excluded warmup and three measured trials per voice, shuffled with seed `20260909`. Same Intel Core i5-1335U laptop, Chromium 153, pinned Nano 0.8 model and ORT Web 1.29.0. The local server sends real COOP/COEP headers; the reports confirm isolation in both the page and inference worker.

| Configuration | Threads | Bella median total | Jasper median total | Outcome |
|---|---:|---:|---:|---|
| FP32 control | 1 | 11.015 s | 7.730 s | Missed target |
| FP32 | 2 | 10.547 s | 11.114 s | Missed target |
| FP32 | 4 | 16.433 s | 9.398 s | Missed target |
| FP32, spinning disabled | 2 | 10.018 s | 15.800 s | Missed target |
| Selective dynamic INT8 | 1 | 13.359 s | 6.643 s | Missed target |
| Dynamic INT8 including convolutions | 1 | Not measured | Not measured | Audio-validity guard rejected the first sentence warmup |

Device activity was not controlled. Large outliers occurred, including a 26.962-second measured Jasper FP32 control request. Do not interpret differences between these sequential runs as reliable speedups or a universal ranking of thread counts. Three trials do not estimate a dependable p95. Raw reports retain every timing, warmup, memory sample and worker hash.

In the FP32 screening trials, `session.run()` accounted for **96.55-99.50%** of complete request time. Normalization, phonemization, tensor preparation, audio shaping and assembly were separately instrumented. Eliminating those smaller stages cannot by itself achieve the requested reduction.

## Quantization and audio checks

The source model contains 2,008 top-level nodes, including 102 MatMul, 60 Gemm, 5 LSTM, 77 Conv and 7 ConvTranspose nodes. Its floating-point weights are FP32. Both experiments use the exact pinned source model; manifests include source/candidate SHA-256 values and operator counts.

| Model | Bytes | Validation |
|---|---:|---|
| Pinned original FP32 | 56,767,095 | Existing model; all screening requests returned finite, non-silent PCM |
| Dynamic MatMul/LSTM UINT8 weights | 31,771,451 | ONNX checker and browser generation passed; latency failed |
| Dynamic MatMul/LSTM/Conv UINT8 weights | 17,845,150 | ONNX checker passed; browser sentence generation returned empty or non-finite audio and was rejected |

The quantizer also converts supported Gemm operations through MatMul and uses signed weights for its quantized LSTM operator. These are mixed-precision models, not entirely INT8 graphs. The convolution-inclusive candidate retains ConvTranspose in floating point.

ORT's dynamic quantizer reordered a Loop ahead of a tensor captured by its body. The reproduction script restores topological ordering while accounting for nested-graph captures, then runs the ONNX checker. Passing a structural check did **not** guarantee valid audio, as the convolution experiment demonstrates.

Observed median output durations in the selective INT8 run were 7.580 seconds for Bella and 5.600 seconds for Jasper, compared with 7.790 and 5.615 seconds in the FP32 control. Finite samples, nonzero amplitude and duration checks are only validity checks. No listening panel, intelligibility score or naturalness equivalence has been established. Neither quantized model was selected for the application.

## Local implementation

- Isolation headers for Next.js, Vercel and Vite development enable CPU threading where supported.
- Thread selection checks isolation, shared memory and available logical processors. The safe application default remains **one thread**; benchmark requests can select other counts.
- Optional worker timings expose planning, phonemization, tensor preparation, inference, shaping and assembly costs.
- The benchmark supports explicit threads, spinning configuration, model overrides identified by SHA-256, voice subsets, alternate sentences, PCM capture and a latency gate.
- Quantized files stay in ignored local storage. The application continues to request the original pinned FP32 model.

## Reproduce

From `voice-lab/`, stage the worker/runtime and start a local harness:

```powershell
npm run prebuild
node scripts/serve-benchmark.mjs
```

In another terminal, run each configuration sequentially:

```powershell
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4318 --threads 1 --voices Bella,Jasper --repeats 3 --profile --audio --output test-results/control
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4318 --threads 2 --voices Bella,Jasper --repeats 3 --profile --output test-results/threads-2
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4318 --threads 4 --voices Bella,Jasper --repeats 3 --profile --output test-results/threads-4
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4318 --threads 2 --no-spinning --voices Bella,Jasper --repeats 3 --profile --output test-results/threads-2-no-spin
```

For a candidate model, use Python with `onnx==1.22.0`, `onnxruntime==1.29.0` and their dependencies installed. Pass the downloaded pinned original model as `source.onnx`:

```powershell
python scripts/quantize-model.py source.onnx candidate.onnx
node scripts/benchmark-voices.mjs --url http://127.0.0.1:4318 --model candidate.onnx --threads 1 --voices Bella,Jasper --repeats 3 --profile --audio --output test-results/int8
```

Add `--ops MatMul,LSTM,Conv` to reproduce the rejected convolution experiment. Never overwrite the source model. Exported `.f32` samples are little-endian Float32 mono PCM at 24 kHz; they are saved after timing, during excluded warmups.

For the full latency gate, omit `--voices` and use at least five repetitions. `latencyGate.passed` requires all eight voices, at least five measured runs each and every measured total below 2,000 ms. Add `--enforce-gate` to return exit code 2 when a completed benchmark misses that condition; runtime failures already return a nonzero exit code. It is a check on this workload and device, not a fleet-wide latency guarantee or speech-quality approval. Test an actual production build with its URL before release. Failed runs now retain summaries of completed trials alongside the failed active request.

## Application validation

- All **19 unit tests** passed, including thread capability selection, cancellation, text preservation, punctuation, guarded audio shaping and WAV construction.
- The production-build UI scenario passed: real model loading, isolated one-thread execution, fresh offline synthesis, 48 kHz WAV export, playback/stop, invalid input, latest-edit cancellation, Auto-play, composition handling, clipboard, theme and mobile layout.
- A separate browser scenario removed document isolation, requested four threads, verified fallback to one, then generated a two-phrase Luna question offline with finite, non-silent PCM.
- `npm run build:vercel` and the retained `npm run build` vinext path both passed. Lint reported zero errors and one existing anonymous-default-export warning in `postcss.config.mjs`.
- Standalone TypeScript checking passed after `next typegen` refreshed route declarations. Running both builders had mixed vinext's generated route types with Next.js's generated validator; no application-source error was involved. The documented check sequence now regenerates types first.
- Desktop and mobile screenshots were inspected. No human listening or intelligibility equivalence test was completed for the quantized candidates.

The first UI run failed because its broad alert selector matched Next.js's hidden route announcer while the model was still loading. The selector was scoped to the application's `main` element; the affected scenario then passed. The fallback scenario had already passed and was not repeated. See [validation records](validation.json).

## Raw artifacts

- [One-thread FP32](cpu-threads-1.json), [two-thread FP32](cpu-threads-2.json), [four-thread FP32](cpu-threads-4.json), [two threads without spinning](cpu-threads-2-no-spin.json)
- [Selective INT8 timings](cpu-int8-1.json), [convolution INT8 rejection](cpu-int8-conv-1.json)
- [Selective quantization manifest](nano-dynamic-u8.json), [convolution quantization manifest](nano-dynamic-conv-u8.json)

The worker SHA changed between early screening and the later spinning experiment because the diagnostic option and conservative default were added. Each report identifies the exact worker it executed.

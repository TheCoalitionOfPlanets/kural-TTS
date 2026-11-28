# Browser-local voice optimization — 19 November 2026

**Rejected by the user: “not same at all.”** Neither compact Pocket variant is selected. The latency results below are experimental evidence, not a solution to the required voice-identity constraint. Preserve the previously approved Madhan-6 voice. No model was replaced or deployed.

The compact FP32 voice-cloning candidate generated the fixed 60-word paragraph in **4.74–4.82 seconds on the laptop's browser CPU**, with **147–154 ms to first audio**, across three measured repeats. It used one WASM thread and no GPU inference. Offline Whisper matched every requested word on both fixtures.

This established fast browser-only inference on the measured device, but it failed the human voice-identity gate. The candidate is a different model conditioned on the same Madhan recording; it is not a compressed copy of the trained F5 checkpoint. The public website and model pin have not changed.

## Open the results

- [Voice comparison](voice-comparison.html): approved Madhan-6 versus compact FP32, plus the INT8 quality regression. All six synthetic clips are embedded.
- [Listening record and sample hashes](listening-review.json).
- [FP32 raw benchmark](evidence/fast-fp32-benchmark.json), [FP32 ASR](evidence/fast-fp32-asr.json).
- [INT8 raw benchmark](evidence/fast-int8-benchmark.json), [INT8 ASR](evidence/fast-int8-asr.json).
- [Prepared voice profile metadata](evidence/voice-profile.json). The original recording and profile bytes remain in the private ignored experiment directory.

## Requirement and current status

The visitor opens the website, downloads model assets into the browser, and synthesizes on their own device. There is no Python/OpenVINO installation, local inference service, CDC inference dependency, or mandatory WebGPU requirement. The existing five-word and 60-word cases remain the bounded comparison fixtures at native generation settings.

The original Madhan F5 architecture still misses the broad-device target. A hard 60-second promise for every possible computer, unlimited text, or first-download network speed is not possible. The measured compact candidate has substantial headroom on this laptop, but older hardware and additional browsers require direct tests before defining a supported-device floor.

## Measured CPU results

Hardware: Intel Core Ultra 9 185H, 22 logical processors, approximately 32 GB RAM. Actual model inference used **one** CPU/WASM thread in Chrome 158.0.8127.36. GPU inference was explicitly disabled. All external browser requests were blocked; verified model/runtime files came from a local static HTTP server.

Each case used one excluded warmup and three measured requests. Sampling used deterministic per-request seed 42. Generation timing includes text preparation, voice-state prefill, recurrent generation, decoding, streaming messages and complete audio collection. It excludes model initialization, voice enrollment, playback, audio export and the later ASR screen.

| Candidate / input | Complete generation, three repeats | First audio, three repeats | Audio duration |
| --- | --- | --- | ---: |
| Compact FP32, five words | 0.522 / 0.519 / 0.521 s | 86 / 85 / 86 ms | 2.32 s |
| Compact FP32, 60 words | 4.742 / 4.756 / 4.817 s | 147 / 148 / 154 ms | 17.04 s |
| Compact INT8, 60 words | 4.847 / 4.822 / 4.796 s | 133 / 134 / 136 ms | 17.20 s |

All repeats within each candidate/case produced the same PCM hash. Outputs were finite, non-silent and within playback range. The experiment rejected generation that reached its frame cap without native EOS; it did not count truncated generation as success. The new model's native speech duration differs from F5's 22.04-second paragraph. No time stretching, gain, EQ, trimming, clipping or output fade was applied to these comparison clips.

FP32 cold initialization with local files took **1.098 seconds**, followed by **3.372 seconds** to encode the original reference. These are separate startup measurements, not internet download timings. Using a prepared fixed-speaker profile can omit the enrollment encoder and original recording from the visitor's downloads. The profile export is **311,296 bytes**, shape `[1,152,512]`, with SHA-256 `dd7be4e9469fca86bb38f022a93811ca5ade979b8762cbe228d64bd12ad5364b`.

That fixed-profile route was then verified in a **non-isolated browser context**, using no enrollment encoder or original recording. All six measured short/long PCM hashes exactly matched the clips on the listening page. Profile loading observed 8 ms; this was a functional check run alongside application checks/build, so use the separate isolated benchmark above for calibrated performance. [Functional evidence](evidence/fixed-profile-nonisolated-benchmark.json). The complete staged model/profile/metadata directory contains **73,598,739 bytes**, plus its small delivery manifest; browser runtime and tokenizer implementation are separate assets. [Candidate delivery manifest](candidate-manifest.json).

## Model assets and optimizations

The candidate is the community ONNX export of Kyutai `english_18m_refl_2026-10`. It uses the released 18.2M model, its native drifting sampler and decoder, and Madhan's unchanged original reference. It has not been fine-tuned on the Madhan-6 checkpoint or accepted as an equivalent speaker model. Source model and export details: [model card](https://huggingface.co/maxime/pocket-tts-18m-onnx), [upstream Pocket TTS](https://github.com/kyutai-labs/pocket-tts).

| Asset set | Bytes |
| --- | ---: |
| FP32 synthesis graphs, tokenizer model and BOS token | 73,273,884 |
| INT8-main synthesis graphs, tokenizer model and BOS token | 35,787,112 |
| Enrollment encoder, used only when preparing a new speaker | 39,127,272 |
| Prepared Madhan reference features | 311,296 |

These figures exclude the browser runtime and tokenizer implementation. The test loaded the enrollment encoder separately and released it after obtaining reference features. The prepared profile provides a fixed-voice delivery route without that encoder or original recording. The new model's smaller size must not be described as lossless compression of F5.

The measured route uses cached voice conditioning, reusable recurrent states and inference sessions, WASM SIMD, one CPU thread, lazy encoder loading, and native streaming chunks. Runtime/model requests were self-hosted and content-verified before testing. The original source, failed experiments and all prior accepted artifacts remain intact.

## Quality gate and rejected optimization

Offline Whisper-small.en recognized all five short words and all 60 paragraph words for FP32. INT8 recognized the short fixture but had **three word errors out of 60** on the paragraph. Its synthesis timing was essentially unchanged. **INT8 is not selected**, despite its smaller download. Raw transcripts are retained without editing expected words.

The same original Madhan reference WAV was hash-verified before use. The test omitted the community worker's optional reference tail processing and 5 ms output fade. Audio clips retain the new model's native generated samples. Earlier Pocket variants were rejected for speaker similarity; this new variant requires a fresh listening decision. ASR, finite audio, a small file, and a fast request do not establish speaker identity, accent or naturalness.

The listening page includes the previously accepted Madhan-6 short and paragraph clips as anchors. No original human recording is embedded. The user rejected this new compact architecture after comparison: “not same at all.” Speed and exact ASR did not preserve the required identity.

## F5 optimizations evaluated separately

CPU FP32 F5 short requests exceeded 60 seconds at one, four and eight WASM threads. The one-thread case reported only one completed step at 36.9 seconds; four threads reported step 5 at 52.8 seconds; eight threads reported step 7 at 58.4 seconds. Thread tuning does not bridge the measured gap.

Actual F5 application-worker short generation with schedule freezing and shape specialization completed in **42.351 seconds** on laptop Intel WebGPU. A GPU-resident Euler/cache experiment measured **42.101 seconds** in the matched follow-up. That approximately 0.25-second difference is too small, with limited paired trials, to establish a useful isolated gain. Earlier resident repeats were 43.337–43.418 seconds. The prototype also exceeded the 60-second cutoff on a 12-word sentence.

The custom GPU path was therefore removed from the application. Its helper and opt-in benchmark remain under `voice-lab/scripts/` for reproducible research. Its archived application runtime and sources remain under ignored `outputs/madhan/gpu-residency-source/`. Progress-step timestamps in that prototype record command submission; complete generation includes final GPU synchronization/readback. Do not treat the earlier 71.9-second non-specialized result as a controlled measurement of GPU residency alone.

The focused GPU review found asynchronous command-error handling and cancellation during readback gaps. Actual Intel GPU tests reproduced both failures, then passed after error scopes and cancellation checks were added to the retained experimental helper. Arithmetic checks ran 32 updates at lengths 3, 257 and 1,025. Application cancellation/reuse checks passed with no stale outputs. The optional custom GPU path remains outside the shipped worker.

## Reproduction and limits

Private experiment directory: `voice-lab/outputs/madhan/pocket18m-feasibility/`. It contains the pinned export, content hashes, original and adapted prototype worker, download evidence, failed setup logs, benchmark harness, samples, and prepared profile. The harness uses existing Playwright, esbuild, ONNX Runtime Web and the existing offline ASR tools. No new application dependency was installed.

Model revision: `maxime/pocket-tts-18m-onnx@9b874ef8e0be4a95a352a0fe0455e064e75404e0`. Prototype inference source: `vidalmaxime/voices-in-your-head@775c51a16ee9d4f482e835151f97e4318571afba`. The local prototype adapts its runtime URLs and CPU settings, rejects missing EOS, and exports reference features. It is not bundled into the application. Fresh result directories are required; failed runs were preserved.

From `voice-lab/`, after the verified files are staged:

```sh
node outputs/madhan/pocket18m-feasibility/run.mjs new-fp32-run
node outputs/madhan/pocket18m-feasibility/run.mjs new-int8-run int8
node scripts/check-madhan-gpu.mjs
npm run check
npm run build:vercel
```

Final existing-application verification passed: **58 Node tests**, lint, TypeScript, and the production build. The retained experimental GPU check passed its arithmetic, injected-error and readback-cancellation cases. Logs are included in `evidence/`. The application worker returned to its earlier reviewed implementation after removing the unhelpful custom GPU branch.

Do not proceed with production integration of the rejected compact model. Its unimplemented cache/recovery, cancellation/voice-switching, additional-device/browser and internet-download tests remain unverified experiments, not pending release approval. Existing application checks cover the existing worker paths; they must not be represented as full production tests of the private compact prototype. No deployment, public profile upload, pinned-model replacement, commit or push was performed. The browser-local CPU target remains unmet by an accepted voice.

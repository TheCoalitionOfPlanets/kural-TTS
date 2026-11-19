# Madhan-6 optimization — 19 November 2026

The optimized FP32 candidate completed the fixed 60-word request in **49.24–50.30 seconds on CDC's RTX 4080 WebGPU**, across three measured runs of the actual application worker. This meets the 60-second warmed-generation ceiling on that fixture and device. It does **not** meet the preferred 30–40 seconds, the CPU target, or a universal client-device guarantee.

You listened to the matched reference and optimized clips and replied **“it sounds good.”** The final benchmark's two WAV files exactly match those approved samples. The model and application changes remain local; the public model revision has not changed.

## Clarified website requirement

The visitor must generate speech on their own device directly in the website, with no installed service or CDC dependency. CPU/browser execution is the compatibility baseline; WebGPU can accelerate supported devices. This report's RTX 4080 result does not establish that requirement. The current candidate fails the local CPU and Intel WebGPU checks. A universal 60-second limit cannot be guaranteed across arbitrary hardware, arbitrary text length, or first-download network conditions. A meaningful acceptance target needs a bounded input and supported device class. Native OpenVINO is outside this browser-only requirement.

Smaller CPU-oriented voice models or a distilled student are feasibility candidates, not accepted replacements. [Pocket TTS](https://github.com/kyutai-labs/pocket-tts#in-browser-implementations) documents community browser implementations and smaller models, but neither those browser exports nor the new model sizes have been benchmarked here with Madhan's voice. Any replacement must pass both actual browser timing and new listening comparison before selection.

## Deliverables

- [Voice comparison](voice-comparison.html): four embedded audio players, usable without a server.
- [Listening acceptance and hashes](listening-review.json).
- [Machine-readable summary](summary.json) and [candidate manifest](candidate-manifest.json).
- Local model directory: `../../voice-lab/outputs/madhan/fp32-optimized/`.
- Export tool: `../../voice-lab/scripts/optimize-madhan.py`.
- Browser benchmark: `../../voice-lab/scripts/benchmark-madhan.mjs`.
- [Raw benchmark evidence](evidence/), including failed runs. Experimental model directories and logs remain under `voice-lab/outputs/madhan/`.

## What changed

The export retains FP32 precision, all 22 sample-dependent transformer blocks, the full 1,134-frame reference, 32 Euler steps, sway −1, CFG 2.0, the vocabulary, and Vocos. It computes text features once per phrase and precomputes timestep-only branches for the exact existing 32-step schedule. Actual phrase dimensions enable runtime shape folding; compilation is included in request timing. The converter checks the exact known FP32 source manifest and every artifact hash before writing a new candidate directory.

No arbitrary trained blocks were removed. No quantization, reference shortening, reduced step count, trimming, clipping, EQ, or output gain was introduced. Previous native FP16/INT8/QAT candidates were rejected in listening, so they were not selected for this candidate.

The candidate explicitly opts into at most two fresh-noise retries when a phrase exceeds the existing audio range guard. Valid output is returned unchanged, apart from F5's existing reference RMS restoration. Operational errors are not retried. All long fixture runs used both retries; that cost is included below. Legacy manifests retain their existing single-draw behavior.

## Size

Sizes below sum graph and conditioning assets; manifests are additional small files. GB means decimal GB.

| Bundle | Asset bytes | Size |
| --- | ---: | ---: |
| Original FP32 reference | 1,423,750,040 | 1.424 GB |
| Optimized FP32 candidate | 891,478,107 | 0.891 GB |
| Current public FP16 bundle | 741,695,443 | 0.742 GB |

The candidate is **37.4% smaller than the FP32 reference**. It is about 20.2% larger than the currently public FP16 bundle. The size reduction must not be described as a reduction from the existing public bundle.

## Final application-worker timings

CDC hardware: Intel Core i7-12700K, NVIDIA RTX 4080 16 GB, Windows, Chrome 157.0.8103.79. The renderer and WebGPU adapter were verified as NVIDIA/Lovelace. The laptop only served verified files and controlled the browser through SSH/CDP; its CPU did not run these GPU trials.

| Input at 1× speed | Measured complete generation | First audio chunk | Output duration | Range retries |
| --- | --- | --- | ---: | ---: |
| “We finished the project together.” | 5.065 / 5.031 / 5.125 s | 5.065 / 5.031 / 5.125 s | 2.144 s | 0 |
| Fixed 60-word paragraph | 49.236 / 49.245 / 50.299 s | 11.255 / 11.178 / 11.227 s | 22.037 s | 2 |

[Canonical raw results](evidence/bench-cdc-app-optimized-final.json) include the exact paragraph, manifest, worker hash, runtime diagnostics, warmups, timings, PCM hashes and cancellation check. All six measured outputs were finite and within playback range. Cancellation produced zero stale chunks; the same worker successfully generated a fresh request afterward.

Method: seed 42, continuous per-request Gaussian noise stream, identical conditioning/text/speed, one excluded warmup per case, three measured repeats. Timing includes shape compilation, rejected draws, encoder, all denoising steps, readback, decoding and ISTFT. It excludes model initialization, loading, playback and WAV writing. Repeats test timing stability with the same noise, **not** reliability across arbitrary random seeds or text.

Cold initialization with local delivery took **20.716 seconds** in the final run. Adding that initialization to the long request exceeds one minute. Internet downloads were not measured. The live chat UI submits phrases separately; its end-to-end wall time has not been measured by this whole-request worker test.

The unmodified FP32 control used the same two-retry policy and continuous noise. Its short runs took 9.49–9.55 seconds. Two long runs completed in 74.009 and 74.001 seconds; the third failed after 11.153 seconds with a WebGPU buffer-download error: “A valid external Instance reference no longer exists.” That run remains a failure, with an undiagnosed cause. These are two completed control trials, not three successful control repeats. [Control evidence](evidence/bench-cdc-app-control-range-policy.json).

## CPU and other GPU limits

- WASM CPU, eight threads, laptop Intel Core Ultra 9 185H: the cached short fixture exceeded 60 seconds. With schedule freezing and shape specialization it again exceeded 60 seconds, having reported only step 7 of 32 at 58.4 seconds. **CPU target remains unmet.** [CPU evidence](evidence/bench-cpu8-frozen32-specialized.json).
- Actual optimized application worker on laptop Intel Arc `xe-lpg` WebGPU: the 12-word sentence “Please check the microphone before we begin recording the final announcement today.” exceeded 60 seconds during warmup. The benchmark stopped; the paragraph was not run. [Laptop evidence](evidence/bench-laptop-app-optimized.json).
- An earlier shape-specialized prototype measured 35.86 seconds for the paragraph, but used a different per-phrase noise recipe and omitted the final successful retry policy. It is not the final reliable application result. Earlier application draws at seeds 42, 1042 and 2042 failed the existing range guard; their evidence is retained.

Windows Chrome initially selected Intel UHD 770 despite the high-performance adapter preference. The CDC test explicitly selected the RTX adapter through ANGLE. The adapter LUID is specific to that boot; it is not a portable application setting. General adapter troubleshooting is documented by [Chrome](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips). Static dimensions and provider behavior are described in [ONNX Runtime WebGPU documentation](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html).

## Quality evidence

The selected checkpoint SHA-256 is `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`. Candidate manifest SHA-256 is `7280ffdd830ac1cc4a075bd719a1bd7a5bb3ca3bc20547b3f67fe74d24945076`. Graph comparisons at two lengths and three timesteps had maximum absolute velocity error **0.000017643**.

Matched full waveform cosine similarity was 0.99999955 for the short sample and 0.99793624 for the paragraph. These outputs are not bit-identical: runtime shape folding and floating-point kernel ordering change sample values. Numerical similarity alone does not establish voice identity.

Offline Whisper-small.en returned the same results for control and optimized samples: zero word errors on the five-word input, and one discrepancy in 60 words (“settled” versus “settle”) on the paragraph. Both transcription files are retained in `evidence/quality-app-*-asr.json`. ASR is a content screen, not a voice-quality test. Your listening approval covers the heard samples; it does not prove zero quality loss for every future request.

## Verification and reproduction

Final checks passed: **58 Node tests**, lint, TypeScript, **8 Python tests**, and the Vercel production build. Check logs are retained under `evidence/`. The built application worker passed the real RTX tests and cancellation/reuse check. The production model pin remains `3b9ebb205a5a511392b34c1af47b92fa5a350f0f`; test fixtures intercepted those asset requests locally, so the worker's displayed model label is not evidence of a public upload.

From `voice-lab/`, using the existing Python environment and verified source:

```sh
/home/dj/projects/cdc/kural-3000/train/vendor/f5-browser-env/bin/python \
  scripts/optimize-madhan.py --source outputs/madhan/fp32-v1 \
  --output outputs/madhan/fp32-optimized-new --freeze-schedule
npm run prebuild
node scripts/benchmark-madhan.mjs \
  --model-dir outputs/madhan/fp32-optimized-new \
  --provider webgpu --threads 1 --cases short,long --repeats 3 \
  --seed 42 --limit-seconds 60 --application-worker \
  --output outputs/madhan/benchmark-new
```

The browser command uses the local GPU. Reproducing CDC timings requires an RTX 4080 browser and verified NVIDIA adapter selection. CPU measurement uses `--provider wasm --threads 8` without `--application-worker`; the public application still requires WebGPU.

No public upload, deployment, commit, or model-pin replacement was performed. Further CPU work requires a separately validated runtime/model strategy; this candidate does not establish CPU feasibility under the requested ceiling.

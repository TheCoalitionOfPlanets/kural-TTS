# All-voice speaking-rate comparison

The same sentence was synthesized at both rates with one warmed browser CPU session: **five trials per voice per rate, 80 measured requests**, plus 16 excluded warmups. Voice order was seeded and shuffled; rate order alternated within adjacent voice pairs. Generation means request-to-complete-PCM, excluding model startup, WAV export and playback. It is distinct from the output audio duration.

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.

| Voice | Generation at 1.0x | Generation at 1.2x | Change in median | Audio at 1.0x | Audio at 1.2x |
|---|---:|---:|---:|---:|---:|
| Bella | 12.809 s | 7.386 s | 42.3% less | 7.790 s | 6.440 s |
| Jasper | 7.754 s | 8.522 s | 9.9% more | 5.615 s | 4.860 s |
| Luna | 7.511 s | 5.845 s | 22.2% less | 5.835 s | 4.970 s |
| Bruno | 13.609 s | 8.087 s | 40.6% less | 6.330 s | 5.300 s |
| Rosie | 8.005 s | 6.854 s | 14.4% less | 7.280 s | 5.660 s |
| Hugo | 7.782 s | 7.619 s | 2.1% less | 4.985 s | 4.585 s |
| Kiki | 6.895 s | 7.910 s | 14.7% more | 5.940 s | 5.125 s |
| Leo | 8.434 s | 7.090 s | 15.9% less | 7.200 s | 5.925 s |

These are medians from one local production-build run on **13th Gen Intel(R) Core(TM) i5-1335U**, Chromium 153.0.8010.12, one WebAssembly thread, pinned FP32 Nano 0.8, 24 kHz, with profiling enabled. Pinned local model files passed SHA-256 checks; networking was disabled after initialization. Timing variation remains despite paired ordering, so the percentages are descriptive, not a guaranteed improvement on another request or device.

At 1.2x, **1/40** measured requests completed below two seconds. The two-second requirement **remains unmet**. All 80 requests returned finite, non-silent PCM. This checks audio integrity, not pronunciation or subjective naturalness. The [raw measurements](benchmark.json) retain every request.

## Interpretation

Model inference accounted for **98.9% of aggregate measured generation time** across all 80 requests. This is the ratio of summed inference time to summed total time, using the recorded stage profiles. Frontend changes alone cannot remove this measured bottleneck.

The only inference setting changed between paired requests is public speed. Both settings use the same production worker, weights, voice archive, preparation and shaping code. The UI now initializes at 1.2x, keeping that setting across voice changes. The underlying model already supported this control; this change selects a faster default rather than introducing a new model or GPU backend. Voice-specific priors remain intact.

The sample is small and the laptop was not an isolated performance test machine. Paired order reduces time/order confounding but cannot eliminate it. Do not compare these timings against a historical run to attribute the difference solely to this change. See [comparison.json](comparison.json) for adjacent pair differences as well as per-voice medians. All eight median audio durations decreased, but generation-time medians increased for Jasper and Kiki. This run does not demonstrate faster generation for every voice.

No other builds, UI tests or model benchmarks were launched during these timed requests. The benchmark runs a real production worker on a fixture page; it bypasses UI replay caching and physical playback. It does not measure Play-click overhead, audible onset, download time, internet reliability, long texts or concurrent users. First PCM and complete PCM nearly coincide because this sentence forms one phrase.

## Evidence

- [benchmark.json](benchmark.json): original checkpoint including all 80 trials, 16 warmups, frame counts, stage timings, rate order, runtime and hashes.
- [comparison.json](comparison.json): derived per-rate gates, paired differences and median comparisons.
- [source-manifest.json](source-manifest.json): source hashes and the prior commit at measurement time; the default-speed changes were uncommitted during measurement.
- Warmup audio hashes are retained in the raw file. The corresponding float32 files remain in ignored local outputs; they are not included in this repository.

## Reproduce

From `voice-lab`, build with `npm run build:vercel`, then start a browser-mode server with `node node_modules/next/dist/bin/next start -p 4319`. Leave `KURAL_NATIVE_URL` unset. In another terminal:

```powershell
node scripts/benchmark-voices.mjs --url http://localhost:4319 --speed 1 --compare-speed 1.2 --repeats 5 --threads 1 --profile --audio --output outputs/benchmarks/speed-comparison --enforce-gate
```

This downloads pinned model assets. The recorded run additionally used `--model-dir` pointing to the pinned local snapshot directory, containing `kitten_tts_nano_v0_8.onnx` and `voices.npz`; both hashes are verified by the harness. Local fixtures remove asset-host availability from this warm inference comparison. The `--enforce-gate` option exits with code 2 if the two-second gate fails, after preserving the results.

Without `--compare-speed`, the benchmark remains a single-rate run; `--speed` defaults to 1.0 for compatibility with earlier recorded workloads. Both speed options accept 0.5 through 2.0.

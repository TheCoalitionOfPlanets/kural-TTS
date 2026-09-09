# First-word streaming: local CPU verification

The local first-word streaming update starts fresh inference as soon as the opening word appears and schedules each returned chunk without the former three-second PCM buffer. All 24 warmed native trials completed; first signal was scheduled between 363 and 683 ms after clicking Live Streaming. These are local scheduling measurements, excluding physical speaker/headphone latency, not a production latency guarantee.

| Voice | First PCM, median | Scheduled playback, median | First signal, median | First signal, maximum |
|---|---:|---:|---:|---:|
| Bella | 485 ms | 501 ms | 585 ms | 683 ms |
| Jasper | 335 ms | 350 ms | 407 ms | 472 ms |
| Luna | 409 ms | 425 ms | 480 ms | 509 ms |
| Bruno | 323 ms | 338 ms | 385 ms | 397 ms |
| Rosie | 380 ms | 395 ms | 456 ms | 464 ms |
| Hugo | 326 ms | 341 ms | 378 ms | 383 ms |
| Kiki | 358 ms | 374 ms | 436 ms | 577 ms |
| Leo | 403 ms | 418 ms | 469 ms | 486 ms |

Measured 2026-09-09T12:54:17.641Z on 13th Gen Intel(R) Core(TM) i5-1335U, Windows, Chromium, Next.js production build, Native ONNX Runtime 1.29.0, four CPU threads, spinning disabled, pinned FP32 Nano 0.8, 24 kHz, speed 1.2x. Three trials per voice; voice order rotates each repetition. The opening word is **Welcome!**. Model loading and all-voice warmup finish before measurement. Each click triggers new synthesis: there is no cached opening recording or pre-rendered paragraph.

First PCM measures click to decoded worker output. Scheduled playback includes the 15 ms Web Audio lead. First signal adds the offset of the first PCM sample whose absolute amplitude exceeds 0.001; it is not a microphone or device-output measurement. Stop ends each first-word trial, then the harness waits for the native queue to drain before the next trial.

## Full paragraph and fallback

The complete 58-word paragraph used 16 phrases and produced 26.445 seconds of audio in the final Jasper native run. The first request followed the first visible word by 0.8 ms; scheduled playback began at 381 ms, with first signal at 438 ms. Maximum scheduling underrun between chunks was 0 ms. Natural pauses inside generated PCM are not counted as underruns.

The final browser WASM fallback run started scheduled playback at 1284 ms and had a maximum scheduling underrun of 1263 ms. Its slower inference does not meet the same smoothness as the local native service. These measurements describe the local native and WASM runs, not the Vercel production deployment. Vercel uses browser inference unless a separately hosted native service is configured.

Adaptive batching uses the audio already queued for playback: an idle worker flushes after 300 ms with low headroom, while up to 1,200 ms and eight-word targets preserve more context when audio is available. Punctuation flushes promptly. Requests are capped at 12 words; 24 pending words pause the typing producer. One inference runs at a time. Unfinished phrases use continuation prosody in both runtimes.

## Validation and reproduction

34 unit/API tests passed. The final production build and TypeScript check passed; lint has zero errors and one existing PostCSS warning. Final native browser tests cover streaming, cancellation, recovery, replay, exact WAV sample hashes, and desktop/mobile layout. The final browser fallback stream also passed; ordinary WASM playback, resampling and Auto-play passed before the final live-only batching adjustment. This is functional and signal-integrity verification, not a subjective naturalness study.

From `voice-lab`, start the native service following [its guide](../../voice-lab/native/README.md), set `KURAL_NATIVE_URL` on the frontend, build with `npm run build:vercel`, and start Next.js on port 3010. Use `http://localhost:3010` as the frontend origin.

```powershell
node scripts/benchmark-live-start.mjs --url http://localhost:3010 --backend http://127.0.0.1:4321 --repeats 3
$env:TEST_BASE_URL='http://localhost:3010'
npx playwright test tests/browser/live-stream.spec.ts
```

Raw evidence: [all first-word trials](first-word.json), [complete native and WASM stream audits](stream-audits.json). The local worktree is `D:\KittenTTS\.cache\live-stream-low-latency`, branch `live-stream-low-latency`.

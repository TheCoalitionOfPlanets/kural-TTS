# Kitten Voice Lab

A browser interface for testing KittenTTS Nano 0.8 against an experimental speech pipeline. Model inference runs in a dedicated browser worker using ONNX Runtime Web. No speech server, Python process, paid API, or API key is needed.

## Start on Windows

```powershell
cd D:\KittenTTS\voice-lab
npm ci
npm run dev
```

Open the Local URL printed by the server (normally http://localhost:3000). Use a current Chrome or Edge browser. The page automatically downloads the pinned Nano weights and eight voices, initializes the model, and warms it up. Allow approximately 60 MB for model files, plus the browser runtime. Subsequent visits reuse the model cache when the browser permits storage. Localhost or HTTPS is required.

1. Wait for **Ready**.
2. Enter English text or select a preset. Choose a voice and 1, 3, or 5 trials per pipeline.
3. Select **Compare voices**. For timing experiments, leave live playback off and keep the tab in the foreground.
4. Listen to both outputs, download WAVs, or use the shuffled listening test before hearing the labeled clips.
5. Export the JSON report containing raw trials, median measurements, configuration, normalized text, phrase boundaries, model revision, and any listening preference.

## What changes in the enhanced pipeline

- A shorter first phrase and subsequent phrase boundaries allow earlier audio delivery on suitable text. This can increase total generation time or affect prosody; the interface reports either outcome.
- Content-preserving English normalization expands month dates, abbreviations, email addresses, and precise currency amounts. Inspect the prepared text to check correctness.
- Energy-based trailing silence trimming retains the final phoneme more conservatively than a fixed 5,000-sample cut. It does not change model weights or add emotion conditioning.
- Optional live playback queues enhanced chunks with the Web Audio API. Saved comparisons use the first trial's actual PCM.

The reference uses a JavaScript adaptation of the original sentence strategy. It is **not exact Python/eSpeak parity**, and the numbers must not be compared directly with `../benchmark-kitten.py`. Both browser pipelines share the model, voice, speed priors, warmed session, single WASM thread, and randomly ordered trials.

**First audio** is time until the first PCM chunk is ready in the worker, including text preparation. Model loading, audio-device output latency, and WAV encoding are excluded. Total generation includes preparation and all sequential inference calls. RTF is generation time divided by generated audio duration; differing pause lengths and pronunciation can change that denominator. Estimated playback gaps model chunk delivery, not actual speaker latency.

The blind preference is a single subjective vote for the current pair. It is kept in memory and available in the report; there is no fabricated MOS or automatic naturalness rating. Nothing here establishes a general benchmark victory. A larger prompt set, multiple listeners, and repeated runs on the target hardware are required to establish an improvement.

## Validation

```powershell
npm test
npx tsc --noEmit
npm run lint
npm run build
```

With the development server running:

```powershell
npx playwright install chromium
npm run test:browser
```

The browser test downloads the real model, synthesizes both outputs, exercises the listening controls and JSON export, checks the mobile layout, and reloads to verify model caching. It needs internet access and may take several minutes on a cold cache. Its automated listening vote tests the UI only and is not human quality evidence. Screenshots and reports are written to ignored `test-results/`.

## Project structure

- `app/page.tsx`: composer, model status, comparison, playback, blind preference, report export.
- `lib/tts.worker.ts`: pinned model downloads, cache, phonemization, ONNX inference, and measured trials.
- `lib/text.ts`: normalization and phrase planning.
- `lib/audio.ts`: median aggregation and float WAV encoding.
- `scripts/build-engine.mjs`: bundles the worker independently to avoid framework code in its runtime.
- `scripts/copy-runtime.mjs`: stages the matching ONNX WASM runtime.

`predev` and `prebuild` regenerate `public/engine/` and `public/ort/`. After editing the worker while the dev server is running, run `node scripts/build-engine.mjs` and reload the page. Source changes do not alter the original Python package.

Your text and generated audio stay on your device. Hosting serves the interface and runtimes; Hugging Face serves the pinned model files. Clearing this site's browser storage removes its model cache. A complete offline page-load experience is not provided by a service worker.

See [THIRD_PARTY.md](THIRD_PARTY.md) for upstream projects.

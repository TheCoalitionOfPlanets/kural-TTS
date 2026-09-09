# How Kural TTS works

Kural TTS is the browser application. Its speech model is still the pinned KittenTTS Nano 0.8 ONNX model; this update does not train or replace its weights. The interface remains a single speech card.

This guide describes default on-device mode. An optional [persistent native CPU service](../native/README.md) now shares the same input preparation and shaping code, but its latency release gate has not passed. Configuring it sends speech text through the site's proxy to that service and returns complete audio. The interface labels server mode and offers an explicit on-device fallback.

## From opening the page to hearing speech

```mermaid
flowchart TD
    A[Open Kural TTS] --> B[Load page and dedicated speech worker]
    B --> C{Model files in browser Cache Storage?}
    C -->|Yes| D[Read model and voice embeddings locally]
    C -->|No| E[Download pinned files from Hugging Face]
    E --> F[Save files in browser Cache Storage]
    F --> D
    D --> G[Initialize ONNX Runtime Web with WebAssembly CPU]
    G --> H[Warm up with a short sentence]
    H --> I[Ready for Play]
    I --> J[Normalize text and plan spoken phrases]
    J --> K[eSpeak NG converts text to phonemes]
    K --> L[Phoneme IDs + voice embedding + speed]
    L --> M[Local ONNX inference produces 24 kHz audio]
    M --> N[Shape silent edges and punctuation pauses]
    N --> O[Transfer phrase to Web Audio for playback]
    O --> P[Generate the next phrase while audio plays]
    P --> M
    N --> Q[Join identical processed phrases for WAV download]
```

1. `app/page.tsx` reads `GET /api/tts` to select the runtime, then starts `/engine/tts.worker.js` in browser mode. A Web Worker is a separate browser execution context, so inference does not run on React's UI thread.
2. `lib/tts.worker.ts` looks in the browser's **Cache Storage** for the pinned ONNX model and `voices.npz`. On a cache miss it downloads both concurrently. The files are about **56.77 MB + 3.28 MB**, in decimal units, before the site and runtime assets. They are ordinary static file downloads; Hugging Face may redirect them to its CDN.
3. The worker also prepares the bundled eSpeak NG phonemizer while these downloads run. ONNX Runtime's JavaScript/WASM files come from the site's `/ort/` directory. There is no Python process on the visitor's device.
4. ONNX Runtime creates an in-memory session using the WebAssembly CPU provider, graph optimizations, and **one inference thread**. A short `Ready.` inference warms it before enabling Play. Stored model bytes save a later download; they do not save a running inference session across page reloads. Loading, initialization, and warm-up can still take time on a cached visit.
5. On Play, the page sends text, voice, and speed to the worker using `postMessage`. This is a local browser message, not an HTTP call. Numbers, dates, units, and abbreviations are expanded. Contractions, questions, and blank-line paragraph boundaries are retained.
6. The planner prefers sentence and clause boundaries. A reasonably sized sentence without a safe pause stays together to retain context; longer input still splits within a bounded character budget. The first phrase can be shorter so playback can begin early.
7. eSpeak NG converts the phrase into phonemes. Its browser wrapper drops punctuation, so `lib/phonemes.ts` restores the punctuation between converted spoken spans, matching the intent of upstream's `preserve_punctuation=True`. The worker maps these sounds and punctuation to token IDs, selects a 256-value embedding for the chosen voice, and passes the tokens, embedding, and speed to ONNX. The model returns a waveform sampled at 24,000 samples per second. The voice-specific speed priors match the pinned model configuration.
8. `lib/prosody.ts` preserves quiet speech endings, trims excess near-silence, shapes pauses, and applies five-millisecond edge ramps. Processed phrases are transferred to the page as Float32Array buffers. Web Audio schedules them on its audio clock while the next phrase is being generated. This is **phrase streaming**, not sample-by-sample streaming from inside the model.
9. The same processed phrases are joined for the WAV download. Selecting 44.1 or 48 kHz resamples the output locally; it does not add detail beyond the native 24 kHz model. Replaying unchanged text, voice, and speed reuses the completed in-memory clip. Closing/reloading the page discards that clip.

## Auto-play while typing

The Auto-play switch opts in for the current visit. Its click unlocks a reusable Web Audio context. Subsequent edits wait for 700 ms of typing inactivity before requesting speech for the latest full text. This is a debounce delay, not a promise of audio within 700 ms: model generation follows it. Input-method composition is allowed to finish first. While the model is loading, the newest edit waits until Ready.

Typing again stops all scheduled audio sources immediately. The worker processes inference serially and keeps only the latest pending request. An already executing WASM phrase may need to finish, but its stale audio and errors are discarded. Stop, clearing text, and disabling Auto-play cancel their requests without terminating the worker or reloading model weights. Manual Play still works. The page closes the reusable audio context on unmount or replaces it when the selected sample rate changes.

## What changed for more natural delivery

- **Punctuation reaches the neural model:** previously, the browser phonemizer silently stripped it. Question marks, commas, ellipses, and other supported punctuation now survive into the model input instead of every phrase losing these prosody cues. This fixes a functional difference from the Python pipeline.
- **Sentence context:** the planner no longer forces every initial sentence into a roughly 100-character fragment when there is no suitable linguistic pause.
- **Punctuation and paragraphs:** quoted question marks and ellipses remain intact, and blank lines produce paragraph boundaries. Unpunctuated final text gets a full stop rather than a continuation comma.
- **Pause hierarchy:** at normal speed, the target trailing quiet spans are about 120 ms for a clause, 240 ms for a sentence, 280 ms for a question, 360 ms for an ellipsis, and 420 ms between paragraphs. These are configurable heuristics. Existing silence and the onset guard affect the final audible gap; these numbers are not measured human prosody labels.
- **Safer joins:** low-energy edge detection keeps a 30 ms onset guard and an 80 ms ending guard. Short ramps reduce boundary discontinuities without pitch-shifting the speech centre. Pause timing follows the speed setting within bounded limits.

Pitch, timbre, emotion, and most intonation are still determined by the pretrained model. This implementation does not insert fake breaths, random pitch variation, an LLM rewrite, or an external voice API. Naturalness is subjective: these changes need listening evaluation, not a claim of a higher MOS score from unit tests.

## Network requests and privacy

| Request | Purpose | Carries speech text/audio? |
| --- | --- | --- |
| Site document, JS, CSS, fonts, worker, and `/ort/` runtime | Load the application | No speech payload in this implementation |
| Hugging Face model and voice files, potentially via CDN redirects | First-load or evicted-cache model download | No speech payload |
| `GET /api/tts` | Select browser or server mode | No speech payload |
| `POST /api/tts`, only in configured server mode | Proxy synthesis to the native service | Entered text sent; complete audio returned |
| Browser `postMessage`, Cache Storage, Web Audio, and Blob APIs | Local preparation, synthesis, playback, export | Local browser operations |
| Site hosting/sign-in | Serve or grant access to the private site | Separate from speech inference |

In default browser mode, synthesis makes no inference HTTP request and text/audio remain on the device. Optional server mode uses the configured native service through the site's proxy; backend credentials remain server-side. File hosts still receive ordinary download metadata such as IP addresses. This is not a promise that a private hosted page can be opened from scratch offline: hosting/sign-in, runtime selection and uncached site files can require a connection. Browser storage can also be evicted or disabled.

The browser integration test disables networking after Ready, synthesizes **new text**, and exports a real 48 kHz WAV. Its local network audit records the requested origins and strips URL query parameters. That test checks the app implementation; it does not audit every hosting service.

## What latency means here

- **Cold-start delay:** site load + uncached downloads + runtime/session setup + warm-up. Preloading on page open, concurrent preparation, and browser file caching help this stage.
- **Time to first audio:** text preparation + phonemization + inference for the first phrase + transfer and playback scheduling + device output delay. Phrase streaming avoids waiting for the entire paragraph. Removing excessive leading silence can reduce the wait to the first audible sound without making inference itself faster.
- **Total synthesis time:** how long it takes to generate all phrases. More phrase boundaries can add overhead; keeping more context can increase first-phrase time. These tradeoffs depend on text and device.
- **Replay delay:** completed identical speech skips inference and plays the cached clip.

The worker keeps the UI responsive; moving inference to a worker is not by itself a faster neural network. Increasing sample rate does not speed inference or make the voice more human. Added pauses lengthen the audio and can make real-time factor look better without saving computation, so the new measurement script reports first-PCM and total milliseconds directly.

The earlier saved benchmark at `../benchmark-results/browser-production-20260908/browser-benchmark.json` measured a browser adaptation of the original sentence strategy against the previous enhanced strategy: median first-PCM 3,610.6 ms versus 1,651.2 ms on one text, Jasper, and three trials. That is about 54% less wait to the first chunk in that run, not a fresh result for this update and not proof of beating upstream Python or human speech quality.

## Validate and measure

With `npm run dev` running in another terminal:

```powershell
npm test
npx tsc --noEmit
npm run lint
npm run test:browser
node scripts/measure-browser.mjs
```

The measurement writes real sample WAVs and `timings.json` under ignored `test-results/performance/`. It runs Bella at 1x on two fixed texts, three trials by default, and disables networking after initialization. First-PCM time excludes loading and playback/device latency. To measure a saved previous bundle, place it under ignored `public/engine/` and pass `--before /engine/tts.previous.worker.js`; remove it before building a release.

For a mentor-facing quality claim, randomize before/after listening samples with identical text, voice, and speed; collect preference and naturalness ratings from multiple listeners. Separately measure cold and warm starts, first audible output, total synthesis time, pronunciation errors, and playback underruns on target devices. A large improvement in emotion or human realism would require evaluating a more expressive model or training with suitable licensed expressive recordings, then validating its browser latency and size.

References: [KittenTTS upstream](https://github.com/KittenML/KittenTTS), [ONNX Runtime Web performance guidance](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html).

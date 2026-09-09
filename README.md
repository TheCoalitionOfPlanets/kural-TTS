# Kural TTS

**Give your words a voice.**

Kural TTS is a browser-based text-to-speech application built on **KittenTTS Nano 0.8**. It combines local neural inference, phrase streaming, punctuation-preserving speech preparation, and interruptible Auto-play in a focused, responsive interface.

The model runs on the visitor's device. A Python server, inference API key, and GPU are not required for the web application.

![Kural TTS brand preview](voice-lab/public/og.png)

[Quick start](#quick-start) · [Architecture](#architecture) · [Optimizations](#latency-optimizations) · [Speech delivery](#more-natural-speech-delivery) · [Results](#measured-results) · [Presentation guide](#presentation-guide)

> **Project scope:** Kural TTS improves the application pipeline around existing KittenTTS weights. It does not introduce a newly trained model. Recorded browser experiments show earlier first audio for specific workloads; they do not establish a general advantage over native KittenTTS or a measured human-naturalness score.

## Features

- **On-device inference:** ONNX Runtime Web executes KittenTTS through WebAssembly on the CPU.
- **Automatic model loading:** assets load when the page opens and are cached where browser storage is available.
- **Phrase streaming:** playback begins when the first processed phrase is available, while later phrases are generated.
- **Auto-play while typing:** an optional 700 ms typing-pause trigger with cancellation and only the newest pending request retained.
- **Eight pretrained voices:** Bella, Jasper, Luna, Bruno, Rosie, Hugo, Kiki, and Leo.
- **Speaking controls:** 0.5x–2x speed, Stop, replay, and WAV download.
- **Natural speech preparation:** English text normalization, preserved punctuation and contractions, contextual phrase boundaries, and deliberate pauses.
- **Native 24 kHz output:** optional local resampling to 44.1 or 48 kHz.
- **Accessible, responsive interface:** labelled controls, keyboard operation, status messages, copy text, and light/dark themes.

## Quick start

### Requirements

- Node.js **22.13.0 or newer**, with npm. Node 22.13+ supports the TypeScript execution used by the local test and measurement scripts.
- Git and a current Chrome or Edge browser for the tested browser workflow.
- Internet access for dependencies and the first model download.

### Run the web application

```powershell
git clone https://github.com/Madan94/kural-tts.git
cd kural-tts/voice-lab
npm ci
npm run dev
```

Open **http://localhost:3000**, or the Local URL printed by the server if that port is occupied. Wait for **Ready**, enter English text, choose a voice, and select **Play**.

The first visit downloads approximately **60.05 MB of model and voice assets**, plus application/runtime files. Cached visits can avoid those asset downloads but still initialize and warm the model. No `.env` file or inference API key is required.

Open the public [Kural TTS demo](https://kural-tts.vercel.app). For your own Vercel deployment, import this repository with `voice-lab` as the Root Directory; its `vercel.json` configures the build automatically. See the [Vercel deployment guide](voice-lab/README.md#deploy-on-vercel).

### Build and run the production version locally

From `voice-lab/`:

```powershell
npm run build
npm start
```

Use the URL printed by the server. Stop the development server first if both commands would use the same port. These default commands use vinext/Vite with the existing Cloudflare/Sites configuration. Vercel uses the separate `npm run build:vercel` command to build the same app with Next.js; preview that build locally with `npx next start`.

`predev` and `prebuild` copy the ONNX runtime assets into `public/ort/` and bundle the speech worker into `public/engine/`. If worker code changes while the development server is already running, rebuild it with `node scripts/build-engine.mjs` and reload the page.

## Architecture

| Layer | Implementation | Responsibility |
|---|---|---|
| Interface | React 19, TypeScript, CSS | Text input, voice settings, state, Auto-play, playback controls |
| Application build/hosting | Next.js on Vercel; vinext/Vite for Cloudflare/Sites | Serve the application and runtime assets |
| Speech worker | Dedicated browser Web Worker | Load the model, prepare text, run serial inference |
| Pronunciation | eSpeak NG through `phonemizer` | Convert English text into phonemes |
| Neural inference | `onnxruntime-web`, WebAssembly CPU | Run the pinned KittenTTS Nano model |
| Asset storage | Browser Cache Storage | Retain downloaded model and voice files |
| Playback/export | Web Audio, `OfflineAudioContext`, Blob APIs | Schedule audio, resample, and create WAV downloads |

```mermaid
flowchart TD
    A[Open Kural TTS] --> B[Load interface and dedicated speech worker]
    B --> C{Model assets cached?}
    C -->|No| D[Download pinned assets from Hugging Face]
    D --> E[Store assets in browser cache]
    C -->|Yes| F[Read cached assets]
    E --> G[Initialize ONNX Runtime and warm up]
    F --> G
    G --> H[Play or Auto-play request]
    H --> I[Normalize text and plan phrases]
    I --> J[Phonemize and preserve punctuation]
    J --> K[Token IDs plus voice embedding plus speed]
    K --> L[Local ONNX inference: 24 kHz waveform]
    L --> M[Shape quiet edges and punctuation pauses]
    M --> N[Transfer phrase to Web Audio]
    N --> O[Play while generating the next phrase]
    O --> L
    M --> P[Join processed phrases for WAV export]
```

### Model loading and inference

1. The page starts `/engine/tts.worker.js` as soon as it mounts. Inference runs outside the interface's JavaScript thread.
2. The worker checks Cache Storage, then downloads missing model and voice files concurrently with phonemizer preparation.
3. It unpacks `voices.npz`, creates one ONNX session using `executionProviders: ['wasm']`, enables graph optimization, and uses **one inference thread**.
4. A short `Ready.` inference warms the session before the interface reports readiness.
5. A local `postMessage()` passes text, voice, speed, and a request identifier to the worker.
6. For each planned phrase, phonemes and supported punctuation become token IDs. The selected voice supplies a **256-value embedding**; the public speed setting is adjusted using the model's voice-specific defaults.
7. The model returns a floating-point waveform at **24,000 samples per second**. The worker processes the phrase and transfers its audio buffer to the page.
8. Web Audio schedules playback on its audio clock. The worker generates subsequent phrases serially. Completed processed audio is retained for the current clip's replay and download.

| Model setting | Value |
|---|---|
| Repository | `KittenML/kitten-tts-nano-0.8` |
| Pinned revision | `7a1db645b1f3ab9420761d87428e042b9cec3f26` |
| Model file | `kitten_tts_nano_v0_8.onnx` — 56,767,095 bytes |
| Voice archive | `voices.npz` — 3,278,902 bytes |
| Provider | WebAssembly CPU, one thread |
| Native audio | Mono, 24 kHz |

This is **phrase streaming**: each phrase finishes inference before it can play. The implementation does not stream individual samples from an inference that is still running.

## Latency optimizations

Different optimizations address different waits. Earlier playback, faster total synthesis, faster startup, and a responsive interface are measured separately.

| Implemented optimization | Effect | Practical limit |
|---|---|---|
| Load on page open | Prepares the model while the user enters text | Moves preparation earlier; does not remove startup cost |
| Concurrent asset and phonemizer preparation | Avoids unnecessary sequential startup work | Still depends on download speed and the device |
| Browser asset cache | Avoids repeated model downloads | Storage can be evicted; a reload still recreates the session |
| Reuse one warmed inference session | Avoids model setup on every request or edit | Model memory remains resident while the page is open |
| Prefer a shorter initial phrase at a suitable boundary | Can reduce time to the first audio chunk | Very short phrases lose context and add per-phrase overhead |
| Generate while audio plays | Overlaps playback with remaining synthesis | Playback can run dry if generation falls behind |
| Trim excess near-silent leading audio | Reduces silence before the first audible sound | Does not accelerate neural computation |
| Transfer audio buffers to the page | Avoids structured-cloning the transferred buffer | The pipeline still makes other copies for playback/export |
| Replay the completed clip | Skips inference for unchanged text, voice, and speed | Only the current completed clip is cached in memory |
| Cancel stale requests and retain only the newest pending edit | Prevents an obsolete Auto-play backlog | An active WASM phrase may finish before cancellation is processed |

The Web Worker improves interface responsiveness; it does not make the model intrinsically faster. Graph optimizations are enabled, but their isolated contribution has not been benchmarked. No custom quantization, pruning, distillation, retraining, or GPU acceleration was added to this browser pipeline.

For an initialized engine and a new Auto-play request:

```text
Last keystroke to first audible speech
  = 700 ms typing-pause threshold
  + any remaining active inference
  + text preparation and first-phrase inference
  + audio scheduling and device output delay
```

Manual Play does not add the typing-pause threshold. Device load, phrase length, and the selected voice affect actual response time.

## More natural speech delivery

The delivery improvements operate before and after the existing neural model. They are intended to improve pronunciation cues, rhythm, and phrase transitions.

| Change | Implementation | Intended benefit |
|---|---|---|
| Read written expressions sensibly | Expand supported numbers, currencies, dates, units, and abbreviations | Fewer awkward readings of common written forms |
| Preserve conversational wording | Retain contractions such as `can't` and `it's` | Avoid unnecessarily formal phrasing |
| Preserve punctuation in model input | Restore punctuation dropped by the browser phonemizer | Retain questions, clauses, and other model prosody cues |
| Keep useful sentence context | Prefer sentence/clause boundaries; avoid forcing every first sentence into a short fragment | Reduce abrupt breaks inside a thought |
| Shape boundary pauses | Distinguish clauses, sentences, questions, ellipses, and paragraphs | Make pacing easier to follow |
| Protect quiet sounds and smooth edges | Retain onset/ending guards and apply short ramps | Reduce clipped endings and boundary discontinuities |

At 1x speed, the configured trailing quiet spans are approximately **120 ms for clauses, 240 ms for sentences, 280 ms for questions, 360 ms for ellipses, and 420 ms for paragraphs**. Final output uses a shorter ending pause. Existing silence and the next onset guard affect the actual audible gap. These are delivery heuristics, not learned emotional labels.

Audio shaping retains about **30 ms before detected speech and 80 ms after it**, and applies **5 ms edge ramps**. The central waveform's pitch is unchanged. Selecting 48 kHz resamples the 24 kHz signal; it does not add detail or make the model more expressive.

**Pitch, timbre, emotion, and most intonation remain properties of the pretrained model.** Kural does not add artificial breaths, random pitch variation, or an LLM rewrite. No blinded preference study or mean opinion score (MOS) evaluation has been completed, so improved human realism remains a listening-evaluation question.

## Auto-play and cancellation

Auto-play is off at the start of each visit. Enabling it prepares a reusable audio context and arms the next edit; it does not immediately read the prefilled demo text.

1. Each edit replaces the pending text and restarts a **700 ms debounce timer**.
2. When typing pauses and the model is ready, the latest **full text** is submitted for synthesis. Input-method composition is allowed to finish first.
3. A new edit stops scheduled audio immediately and invalidates the previous request.
4. The worker runs one inference request at a time and retains only the latest pending request. Results and errors from obsolete requests are discarded.
5. Stop, clearing the text, or disabling Auto-play cancels the relevant work while keeping the worker and model session loaded.

An executing WASM phrase may finish before the worker handles cancellation. Its stale audio is discarded. Auto-play currently regenerates the latest full text; it does not speak only newly appended words. The 700 ms setting is a trigger delay, not a guarantee of audible speech within 700 ms.

## Network behavior and privacy

The application fetches its page/runtime assets from the site and missing model/voice assets from Hugging Face, potentially through CDN redirects. These downloads do not contain the entered speech text or generated audio.

Speech requests use browser messaging. The application has **no TTS inference HTTP endpoint and no OpenAI, ElevenLabs, or hosted Kitten inference call**. Text and audio remain in browser memory for this pipeline; completed audio is downloaded only when the user chooses to save it.

The integration test disables networking after **Ready**, then generates new text and exports a real WAV. This demonstrates local synthesis after initialization. It does not guarantee that a fresh page, private-site sign-in, or missing application assets can load offline. File hosts still receive ordinary request metadata such as IP addresses.

## Measured results

The following are recorded engineering observations from **8 September 2026**, not guarantees for every device or the current Auto-play interaction. The native and browser experiments use different runtimes and workloads and should not be presented as a single direct competition.

### Earlier browser phrase-streaming experiment

Same pinned model, Jasper at 1x, one WASM thread, warmed shared session, one story prompt, and three repetitions per strategy. Pipeline order was randomized within each pair.

| Median metric | Original browser strategy | Enhanced browser strategy |
|---|---:|---:|
| First PCM chunk ready | 3,610.6 ms | 1,651.2 ms |
| Total synthesis | 5,387.4 ms | 5,334.4 ms |

First audio became available **54.3% earlier in this run**, while total synthesis was approximately unchanged. This result predates the later voice-delivery and Auto-play changes. First PCM readiness excludes physical speaker onset, and three trials do not establish a general speedup.

[Report and configuration](benchmark-results/browser-production-20260908/BENCHMARK_REPORT.md) · [Raw browser results](benchmark-results/browser-production-20260908/browser-benchmark.json)

### Later voice-delivery evaluation

Bella at 1x, 24 kHz, one WASM thread, two texts, and three repetitions per version. Values exclude model loading, audio-device latency, and WAV encoding.

| Text | Previous first PCM | Updated first PCM | Previous total synthesis | Updated total synthesis |
|---|---:|---:|---:|---:|
| Station story | 10.12 s | 7.40 s | 29.83 s | 23.50 s |
| Dialogue and paragraph | 7.15 s | 4.56 s | 22.10 s | 20.89 s |

This run was affected by system load and low free memory on an Intel Core i5-1335U with about 16 GB RAM. Versions ran in separate groups, so order and load effects remain. Estimated accumulated playback gaps were still present; continuous instant speech was not established. These observations do not isolate the causal effect of each change.

Restored punctuation and pause shaping also changed output duration. Added silence can improve real-time factor without reducing computation, so **first-PCM and total milliseconds are the primary evidence here**.

[Evaluation and limitations](voice-lab/docs/EVALUATION_2026-09-08.md) · [Raw measurements](voice-lab/docs/speech-evaluation-2026-09-08.json)

### Native KittenTTS CPU baseline

The Python benchmark completed **60 trials**: six texts, five repetitions, both full and streaming APIs, and two warm-ups per API. It used Jasper at 1x on the same CPU family, with the native CPU execution provider.

| Selected native metric | Recorded value |
|---|---:|
| `Hello.` full synthesis, median | 562 ms |
| Paragraph full synthesis, median | 6,041 ms |
| Paragraph streaming first chunk, median | 1,393 ms |
| Paragraph streaming total, median | 6,105 ms |
| Aggregate full-generation real-time factor | 0.313 |
| Aggregate streaming real-time factor | 0.328 |

KittenTTS already supports streaming. Our contribution is the browser integration and delivery pipeline. These native figures use a different paragraph and runtime from the browser experiment and do not establish that Kural beats upstream KittenTTS.

[Complete CPU report](benchmark-results/nano-cpu-20260908-112635/BENCHMARK_REPORT.md) · [Raw trials](benchmark-results/nano-cpu-20260908-112635/trials.csv) · [Representative paragraph WAV](benchmark-results/nano-cpu-20260908-112635/audio/stream_06.wav)

## Testing and reproduction

### Browser application checks

From `voice-lab/`:

```powershell
npm test
npx tsc --noEmit
npm run lint
npm run build
```

For actual browser inference, keep `npm run dev` running in a separate terminal, then run:

```powershell
npx playwright install chromium
npm run test:browser -- --output=test-results/browser
node scripts/measure-browser.mjs --repeats 3
```

The integration test covers real model loading, offline synthesis after initialization, WAV export, replay, Stop, Auto-play cancellation, composition input, clipboard, themes, and responsive layout. Cold model loading can take several minutes on a slow device or connection.

The measurement script saves `timings.json` and listening WAVs under ignored `voice-lab/test-results/performance/`. It measures the current worker. Historical before/after reproduction also requires the exact previous worker; a saved previous bundle is not shipped in a fresh clone. Do not invent a baseline from an arbitrary older version.

The Auto-play implementation was validated with **17 unit tests**, a real-model browser integration test, TypeScript, lint, and a production build. Functional checks verify behavior; they do not score naturalness.

### Optional native Python benchmark

Python is needed only for the native library and baseline benchmark. Python 3.12 was used for the recorded run. From the repository root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install . psutil
.\.venv\Scripts\python.exe .\benchmark-kitten.py --model nano --voice Jasper --mode both --repeats 5 --warmups 2 --cache-dir .cache/models
```

The script prepares model files, launches an offline CPU worker for timing, and writes a new timestamped results directory. It measures first chunk readiness and total synthesis, saves representative WAVs, and records environment/model metadata. It does not play audio or compute a naturalness score. Its historical docstring uses a different filename; the checked-in entry point is **`benchmark-kitten.py`**.

## Repository layout

```text
kural-tts/
├── voice-lab/                 Browser application
│   ├── app/                  Interface, styling, and metadata
│   ├── lib/
│   │   ├── tts.worker.ts     Model loading and ONNX inference
│   │   ├── text.ts           English normalization and phrase planning
│   │   ├── phonemes.ts       Punctuation-preserving phonemization
│   │   ├── prosody.ts        Silence guards, pauses, and audio ramps
│   │   ├── latest-job.ts     Serial queue with replaceable pending work
│   │   └── audio.ts          Float WAV encoding and metric helpers
│   ├── scripts/              Runtime staging, bundling, and measurement
│   ├── tests/                Unit tests and browser integration test
│   ├── docs/                 Detailed pipeline and evaluation evidence
│   └── public/               Brand asset and component license notices
├── kittentts/                Retained upstream Python library
├── tests/                    Upstream Python tests
├── benchmark-kitten.py       Native CPU benchmark entry point
├── benchmark-results/        Recorded reports, metrics, and sample audio
├── docs/UPSTREAM_README.md    Original upstream documentation snapshot
└── LICENSE                   Apache-2.0 license
```

The browser application is a normal directory in this repository: no submodule initialization is required. The web application does not call the retained Python package. Model weights, installed dependencies, virtual environments, build output, and local browser traces are not checked in.

## Presentation guide

Use this sequence for a technical walkthrough:

1. **Problem:** speech interfaces should begin responding quickly, remain responsive during edits, and deliver understandable, well-paced speech.
2. **Architecture:** demonstrate that model loading, phonemization, inference, playback, and export run in the browser; explain the limited role of the hosting server.
3. **Optimization:** explain warm-session reuse, asset caching, phrase streaming, overlapping playback/generation, and cancellation. Distinguish earlier delivery from faster total computation.
4. **Natural delivery:** show a question, a contraction, a number, and a paragraph break. Explain preserved model cues and deterministic pause shaping without claiming new training.
5. **Demonstration:** wait for Ready, play a short paragraph, replay unchanged text, enable Auto-play, edit the text, stop speech, and download a WAV.
6. **Evidence:** present the relevant benchmark configuration alongside its numbers, then explain what has not been established.
7. **Next evaluation:** test matched texts, voices, settings, devices, and system load; measure first audible output and playback gaps; collect blinded naturalness and pronunciation ratings from listeners.

**Suggested project description:** “Kural TTS brings KittenTTS Nano into the browser and improves the speech delivery pipeline through local inference, phrase streaming, punctuation-preserving preparation, and responsive cancellation. We measured earlier first audio in specific browser experiments, with blinded listening studies planned to assess naturalness.”

## Limitations and next steps

- The current preparation pipeline is English (`en-us`); multilingual and Tamil synthesis are not established by this implementation.
- Input is limited to 1,500 characters, with additional guards for unusually long words and phoneme sequences.
- CPU inference time and first-load memory requirements vary by device. Streaming can have gaps when generation falls behind playback.
- Auto-play regenerates the full text after a typing pause; incremental append-only speech is future work.
- Stronger claims about emotion and human realism require controlled listening evidence. More expressive models or training would be separate model-development work.
- Quantization, multithreading, and adaptive phrase sizing are candidates for measured experiments, not completed optimizations in this release.

## Attribution and license

Kural TTS builds on [KittenML/KittenTTS](https://github.com/KittenML/KittenTTS) and retains the upstream Python source and Git history. The base Python checkout is commit `be5758500b731b8fc674acc62ea480d3022b7ebe`. The browser application's existing history is also retained when importing it into this repository.

See [LICENSE](LICENSE) and the browser [third-party notices](voice-lab/THIRD_PARTY.md). Model and voice assets are downloaded separately; their terms are documented by the [KittenTTS Nano model repository](https://huggingface.co/KittenML/kitten-tts-nano-0.8). Bundled component notices, including eSpeak NG, are retained under [voice-lab/public/licenses](voice-lab/public/licenses).

Further reading: [complete browser pipeline](voice-lab/docs/VOICE_PIPELINE.md), [ONNX Runtime Web performance guidance](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html), and [Web Worker documentation](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers).

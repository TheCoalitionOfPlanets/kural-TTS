# Kural TTS

**Give your words a voice.**

Kural TTS is a voice assistant that turns **streamed OpenRouter responses into speech**. The server obtains the text answer; the browser splits it into phrases and runs the selected speech model. Compatible ONNX voice packages added to `voice-lab/public/<folder>/` are discovered automatically, without per-voice UI code or workers.

Browser speech inference requires no Python server or GPU. **Chat requires a server-side `OPENROUTER_API_KEY`**; that key is not sent to the browser. Hugo uses KittenTTS Nano 0.8, and imported KittenTTS 2 packages such as Jack and Female Student use a shared ONNX worker. Hugo can also use an optional configured native CPU service.

The voice selector also includes **Madhan-tuned** and **Kavi-tuned**, Qwen3-TTS 0.6B voices fine-tuned by Kural 4000. Each downloads a 1.07 GB Q7 bundle from Hugging Face on first use and runs in the browser on the Fusor WebAssembly CPU runtime. See [the fine-tuned voices](voice-lab/README.md#madhan-tuned-and-kavi-tuned-voices).

![Kural TTS brand preview](voice-lab/public/og.png)

[Quick start](#quick-start) · [Architecture](#architecture) · [Add a voice](#add-a-voice-folder) · [Optimizations](#latency-optimizations) · [Speech delivery](#more-natural-speech-delivery) · [Results](#measured-results) · [Presentation guide](#presentation-guide)

> **Project scope:** The architecture below describes the current chat application. Benchmark tables and sections explicitly marked historical preserve earlier KittenTTS and F5 experiments. They do not establish a general advantage over native inference or a measured human-naturalness score.

## Features

- **Spoken AI replies:** OpenRouter streams text while the selected engine generates speech phrase by phrase.
- **Automatic voice discovery:** compatible `public/<folder>/` packages appear in the menu during development; production builds generate the same catalog for deployment.
- **Shared ONNX inference:** imported KittenTTS 2 voices use one browser worker implementation, with package-specific model, vocabulary and styles.
- **On-device processing:** ONNX Runtime Web uses WebAssembly CPU; the built-in KittenTTS 0.8 engine also supports optional WebGPU with CPU fallback.
- **Cached assets and warm sessions:** model files are cached where browser storage is available, and the initialized session is reused across phrases.
- **Speech controls:** adjustable speed, Stop, replay, and a synchronized transcript. Each completed answer has a locally generated WAV recording.
- **Speech preparation:** English normalization, pronunciation dictionaries, punctuation-aware pauses and gentle audio joins.
- **Native 24 kHz audio:** optional local resampling to 44.1 or 48 kHz for playback and recording.
- **Responsive interface:** keyboard-accessible controls, copy text, status messages and light/dark themes.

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

Create `voice-lab/.env.local` before asking a question:

```dotenv
OPENROUTER_API_KEY=your-openrouter-api-key
# Optional model override; this is the current default:
OPENROUTER_MODEL=google/gemini-3.1-flash-lite
```

Restart the development server after changing environment variables. Open the Local URL printed by the server, normally **http://localhost:3000**. Wait for the voice to finish loading, enter a question, and select **Send** or press Enter. Use the voice badge to select another voice.

Hugo's first load downloads approximately **60.05 MB of model and voice assets**, plus runtime files. Imported voices download their own packages when selected. Cached visits avoid those downloads when storage is available, but still initialize and warm the inference session.

Open the public [Kural TTS demo](https://kural-tts.vercel.app). For your own Vercel deployment, import this repository with `voice-lab` as the Root Directory; its `vercel.json` configures the build automatically. Set `OPENROUTER_API_KEY` in the hosting environment as well; local `.env.local` is not committed.

Automatic Vercel deployments from `main` remain disabled. Production releases use an explicit Vercel CLI deployment; a Git push alone does not update the demo. Browser CPU inference remains the default, with experimental GPU acceleration available on supported devices. The optional native backend is not enabled on the public demo.

### Build and run the production version locally

From `voice-lab/`:

```powershell
npm run build
npm start
```

Use the URL printed by the server. Stop the development server first if both commands would use the same port. These default commands use vinext/Vite with the existing Cloudflare/Sites configuration. Vercel uses the separate `npm run build:vercel` command to build the same app with Next.js; preview that build locally with `npx next start`.

`predev` and `prebuild` discover voice packages into `public/voices.json`, copy the ONNX runtime assets into `public/ort/`, and bundle the speech workers into `public/engine/`. `npm run dev` also watches for package changes. If worker code changes while the development server is already running, rebuild it with `node scripts/build-engine.mjs` and reload the page.

## Architecture

**OpenRouter generates the answer text. ONNX Runtime generates speech from that text on the user's device.** The selected voice's model and style data determine how the answer sounds; the ONNX model is not sent to OpenRouter.

| Layer | Implementation | Responsibility |
| --- | --- | --- |
| Chat server | [`app/api/chat/route.ts`](voice-lab/app/api/chat/route.ts) | Validate the question, call OpenRouter with the server's key, forward text deltas |
| Answer segmentation | [`lib/chat-stream.ts`](voice-lab/lib/chat-stream.ts) | Accumulate text fragments and release speakable phrases |
| Voice discovery | [`scripts/voice-catalog.mjs`](voice-lab/scripts/voice-catalog.mjs) | Validate packages and generate the voice catalog |
| UI and scheduling | [`app/page.tsx`](voice-lab/app/page.tsx) | Select a voice, send one phrase at a time, buffer and play audio |
| Imported ONNX engine | [`lib/onnx-voice.worker.ts`](voice-lab/lib/onnx-voice.worker.ts) | Load a package, prepare tensors, run inference and return audio |
| Pronunciation | [`lib/kitten-g2p.ts`](voice-lab/lib/kitten-g2p.ts) | Misaki dictionaries/rules, CMUdict and eSpeak fallback for KittenTTS 2 English |
| Audio shaping | [`lib/prosody.ts`](voice-lab/lib/prosody.ts) | Preserve quiet endings, add boundary pauses and apply fades |
| Playback/recording | Web Audio, `OfflineAudioContext`, [`lib/audio.ts`](voice-lab/lib/audio.ts) | Schedule PCM, resample output and create a replayable WAV |

```mermaid
flowchart TD
    A[User sends a question] --> B[Kural server: POST /api/chat]
    B --> C[OpenRouter streams answer text]
    C --> D[Server forwards NDJSON text deltas]
    D --> E[Browser accumulates and segments phrases]
    V[Discovered voice package] --> W[Load model and styles in shared worker]
    W --> X[Initialize and warm ONNX Runtime session]
    X --> F[Selected speech worker]
    E --> F
    F --> G[Normalize text and convert words to phonemes]
    G --> H[Token IDs + voice style + speed tensors]
    H --> I[session.run produces 24 kHz PCM]
    I --> J[Trim edges, shape pauses and transfer audio]
    J --> K[Buffer and schedule through Web Audio]
    K --> L[Speakers and transcript reveal]
    J --> M[Join completed audio into a replayable WAV]
```

### From OpenRouter fragments to speech requests

1. `ask()` creates an answer/job ID and calls `streamAnswer()`, which posts `{prompt}` to `/api/chat`. The current implementation sends the new question and a system instruction to OpenRouter; it does not send the previous visible conversation.
2. The server asks the configured model for plain conversational English with normal punctuation and no Markdown. It requests streaming with a 512-token limit.
3. OpenRouter returns SSE events. The server reads `choices[0].delta.content`, removes some formatting markers, and forwards newline-delimited JSON such as `{"delta":"The sky looks blue "}`. A final `{"done":true}` marks a complete answer; truncated/error streams are reported as failures.
4. `AnswerSegmenter` buffers these fragments, which may split individual words. It prefers sentence or clause punctuation and forces bounded splits for long passages. It does not send every token directly to ONNX.
5. `pumpLive()` queues the phrases and posts one `generate` request at a time to the selected worker, carrying the phrase text, job ID, speaker ID, speed and continuation flag. The next request starts when the previous one completes. OpenRouter can still be writing while inference and playback proceed.

### How ONNX Runtime is loaded and reused

Imported KittenTTS 2 packages all use `/engine/onnx-voice.worker.js`. Its URL identifies the folder and content revision from the catalog. It has no Jack-specific filename or menu-name routing.

On selection, the worker fetches `meta.json`, reads the model filename and vocabulary, then loads the ONNX graph, `style.bin` and `lexicon.json`. Cache Storage retains downloaded assets where available. Content revisions change when any package asset changes, so replacing a model does not keep using its previous cached bytes.

The worker imports `onnxruntime-web/wasm`, points `ort.env.wasm.wasmPaths` at the site's `/ort/` runtime assets, and selects a supported thread count. The application currently defaults to one ONNX inference thread; explicit requests are constrained by hardware, shared-memory availability and cross-origin isolation.

The central initialization operation is:

```ts
const session = await ort.InferenceSession.create(model.data, {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
```

The worker checks the model's expected input/output names and runs a short `Ready.` warm-up before enabling the composer. **This same in-memory session is reused for subsequent phrases and answers.** Switching voices terminates the old worker and initializes the newly selected package. Cached files save download time, but a page reload still requires a new session and warm-up.

### How a phrase becomes ONNX inputs and a waveform

For the imported KittenTTS 2 path:

1. `planText()` normalizes expressions into pronounceable words, for example `It costs $12.` becomes `It costs twelve dollars.` It also plans phrase boundaries.
2. `KittenG2P` converts words into phoneme symbols using the training-compatible dictionaries and pronunciation rules. Unknown words fall back through CMUdict and eSpeak.
3. The worker maps phonemes through the package vocabulary and forms `[0] + phoneme IDs + [10] + [0]`. Long phoneme sequences are split at spaces where possible.
4. It selects one 256-value style row from `style.bin`, using `min(token_count - 1, styleRows - 1)`, and builds the model inputs:

| Tensor | Type and shape | Purpose |
| --- | --- | --- |
| `input_ids` | int64 `[1, token_count]` | Pronunciation encoded as token IDs |
| `style` | float32 `[1, 256]` | Voice conditioning from the selected package |
| `speed` | float32 `[1]` | Requested speaking speed |

The neural inference call is:

```ts
const outputs = await session.run(feeds);
const waveform = outputs.waveform.data;   // float32 audio samples
const durations = outputs.durations.data; // token/frame durations
```

The ONNX graph returns the waveform directly; Kural does not call a separate vocoder service. The worker uses durations to trim boundary frames, clamps samples, rejects silent output, applies fades, and calls `shapePhrase()` for quiet-edge guards and punctuation-dependent pauses. Inputs and outputs are disposed after their audio has been copied; the warmed session stays available.

### How the browser turns the waveform into sound

The worker transfers **mono float32 PCM at 24,000 samples per second** back to the page. For ordinary ONNX voices, the UI uses each completed phrase request's audio. It buffers a small adaptive reserve, then `queueAudio()` copies the PCM into an `AudioBuffer` and schedules an `AudioBufferSourceNode` on the Web Audio clock after the previous buffer.

Playback and inference overlap: phrase one can play while phrase two is being generated. Buffering reduces gaps, but a slow device can still fall behind. Transcript cues follow playback; they are estimates rather than model-provided word alignments.

After the answer finishes, Kural joins the completed PCM pieces, resamples if the selected output rate is 44.1 or 48 kHz, and writes a float WAV. A local Blob URL attaches the recording to the answer for replay without another OpenRouter request or ONNX inference. Higher output sample rates do not add detail to the model's native 24 kHz audio.

Stop aborts the text stream, stops scheduled playback and cancels the worker job. Job IDs suppress stale results. A synchronous WASM computation may finish before handling cancellation, but its cancelled audio is not played.

### Other engine paths

| Voice type | Execution path |
| --- | --- |
| Imported KittenTTS 2 packages | Shared `onnx-voice.worker.ts`, local package assets, browser WebAssembly CPU |
| Built-in Hugo / KittenTTS 0.8 | Pinned Hugging Face graph and `voices.npz`; `tts-engine.ts` shared by CPU and optional WebGPU workers |
| Configured native speech | Hugo's worker calls `/api/tts`, which proxies answer phrases to the native service and returns audio |
| Madhan-tuned / Kavi-tuned | Separate Qwen3-TTS Q7 browser runtime with reference profiles and live audio chunks |

The built-in model has its own phoneme alphabet, embedding-row selection and speed priors. These must not be substituted for the imported KittenTTS 2 conventions. Qwen also uses its own synthesis and buffering logic. All paths share the OpenRouter answer, phrase scheduling and playback structure.

See [the full pipeline guide](voice-lab/docs/VOICE_PIPELINE.md) and [native service configuration](voice-lab/native/README.md).

## Add a voice folder

A compatible package has this structure:

```text
voice-lab/public/my_voice/
├── meta.json
├── model.onnx
├── style.bin
└── lexicon.json
```

`meta.json` declares `engine: "kitten-tts-2"`, the ONNX filename, complete phoneme vocabulary, `sampleRate: 24000` and the style-row count. It can also supply a display name and description. The model must use the tensor contract described above. **An arbitrary ONNX file by itself cannot identify its pronunciation rules or voice conditioning.**

While `npm run dev` is running, the filesystem watcher scans every two seconds and the visible, idle UI refreshes every five seconds, on window focus, and when opening the menu. New packages appear without code changes or a page reload. Additions preserve the currently loaded engine; updates/removals of the selected package are applied after an active answer finishes. Invalid packages produce diagnostics without hiding healthy voices.

To package a compatible training export, run from `voice-lab/` using a Python environment with NumPy and Misaki:

```sh
python scripts/import-voice.py --model /path/to/export --out public/my_voice --name "My Voice"
```

Production builds regenerate `public/voices.json` before bundling. **Rebuild and redeploy after adding a package to a hosted application**; the deployed site cannot see folders copied onto your laptop. For the full metadata format and commands, see [VOICE_PACKAGES.md](voice-lab/docs/VOICE_PACKAGES.md).

## Latency optimizations

The following optimization discussion and recorded measurements include the earlier KittenTTS 0.8 speech interface. References to its eight voices, Auto-play and manual Play describe that historical interface, not the current chat controls. The current runtime paths are documented above.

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

The Web Worker improves interface responsiveness; it does not make the model intrinsically faster. Graph optimizations are enabled, but their isolated contribution has not been benchmarked. The app uses the original FP32 model without custom quantization, pruning, distillation or retraining. Optional GPU acceleration is described below.

For an initialized engine and a new Auto-play request:

```text
Last keystroke to first audible speech
  = 700 ms typing-pause threshold
  + any remaining active inference
  + text preparation and first-phrase inference
  + audio scheduling and device output delay
```

Manual Play does not add the typing-pause threshold. Device load, phrase length, and the selected voice affect actual response time.

### Why voices have different latency, and the faster default

All eight voices share the same model weights and ONNX session. The selected 256-value voice embedding changes the model's delivery, including its predicted phoneme durations. A longer waveform requires more work in the duration-dependent parts of the model and waveform decoder. The fixed text-processing work remains, so inference latency is not proportional to audio length. CPU scheduling and measurement variation also affect individual requests.

The upstream configuration supplies speed priors of **0.9 for Hugo and 0.8 for the other seven voices**. Kural preserves those priors and multiplies them by the public speed setting. At the old public 1.0x setting, the benchmark sentence produced about **7.79 seconds for Bella and 4.99 seconds for Hugo**. These are output lengths, not generation times. A shared speed setting does not imply a shared speaking rhythm or identical latency.

The interface now starts at **1.2x for every voice**, and keeps that rate when switching voices. The actual model speed inputs become **0.96** for seven voices and **1.08** for Hugo. In the pinned ONNX graph, `speed` feeds a `Div` followed by duration rounding and clipping. Raising it shortens predicted durations before waveform generation; the player still plays the resulting 24 kHz samples at their normal sample rate. This can reduce both speaking time and synthesis work without resampling playback to a higher pitch.

Duration rounding, minimum durations, fixed computation, and quiet-edge shaping mean neither audio length nor inference time is guaranteed to fall by exactly 1/1.2. The slider still allows **1.0x** and the full **0.5x–2x** range. Faster delivery is a user preference, not evidence of better naturalness or a two-second latency guarantee.

### Would WebGPU reduce latency?

**Possibly, depending on the model, device, and sentence length. It does not make latency decrease continuously with use.** GPU acceleration can shorten model computation, but initialization, shader preparation, transfers between CPU and GPU, and returning audio to CPU memory add overhead. Short phrases can therefore see little benefit or become slower. Warmed inference must be measured separately from the first run. See [ONNX Runtime WebGPU guidance](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html).

The app includes **Use GPU acceleration (experimental)**. CPU remains the default. Selecting GPU starts a separate worker importing `onnxruntime-web/webgpu`, with the matching ORT 1.29.0 Asyncify assets and `['webgpu', 'wasm']` providers. Both workers share `lib/tts-engine.ts`, including the original model, normalization, phonemization and audio shaping. Unsupported operations can run on WASM; unavailable hardware and recoverable GPU errors fall back to a CPU session. The UI reports when CPU fallback is active.

The new [WebGPU benchmark report](benchmark-results/webgpu-20260909/REPORT.md) contains paired CPU/GPU tables for all eight voices, text-length comparisons, raw timings, GPU execution evidence, recovery checks and limitations. Its benchmark speed is **1.2x**. The older eight-voice and CPU optimization tables below are historical CPU-only results. Graph capture remains disabled because this speech model uses variable shapes and CPU operations; see [performance diagnosis](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html).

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

## Historical Auto-play and cancellation

This describes the earlier direct-text interface. The current chat UI uses Send and Stop, while retaining the worker job-cancellation mechanism.

Auto-play is off at the start of each visit. Enabling it prepares a reusable audio context and arms the next edit; it does not immediately read the prefilled demo text.

1. Each edit replaces the pending text and restarts a **700 ms debounce timer**.
2. When typing pauses and the model is ready, the latest **full text** is submitted for synthesis. Input-method composition is allowed to finish first.
3. A new edit stops scheduled audio immediately and invalidates the previous request.
4. The worker runs one inference request at a time and retains only the latest pending request. Results and errors from obsolete requests are discarded.
5. Stop, clearing the text, or disabling Auto-play cancels the relevant work while keeping the worker and model session loaded.

An executing WASM phrase may finish before the worker handles cancellation. Its stale audio is discarded. Auto-play currently regenerates the latest full text; it does not speak only newly appended words. The 700 ms setting is a trigger delay, not a guarantee of audible speech within 700 ms.

## Historical Live Streaming demo

This describes the earlier simulated typing demo. The current application streams real OpenRouter responses as described in the architecture section.

Select **Live Streaming** inside the text box after the engine is ready. It replaces the current text with a built-in sample paragraph, revealing a word every **200 ms** while the speech queue has room. The first word is submitted immediately. Later words are grouped at punctuation or four available words, with a 300 ms deadline when playback headroom is low. When audio is already queued, batching uses up to eight words and up to 1,200 ms of lookahead to preserve more context; it tightens again as headroom falls. Each request contains at most 12 words. A 24-word backlog pauses typing until synthesis catches up. Incoming words continue appearing while inference and playback run. The selected voice, speed and sample rate apply to the whole stream.

Live Streaming has its own ordered phrase queue. It permits one synthesis request at a time and retains later words when inference falls behind typing. It does not send the growing paragraph repeatedly through Auto-play's replacement queue. All phrase requests share one playback-session identity, so subsequent words do not cancel scheduled audio. Finished phrase PCM is joined in order for **Download Audio** and cached replay.

**Stop streaming** or the main **Stop** button cancels typing, discards queued sentences and stops playback. Text already typed stays visible. The text box is read-only during the stream; voice controls are locked, and Auto-play is switched off to prevent conflicting requests. Once playback finishes or is stopped, the controls are available again.

This is a demonstration of incoming text using a built-in paragraph, not an LLM connection or a microphone stream. There is **no initial PCM buffer or sentence wait**. The first returned audio is scheduled immediately with 15 ms of scheduling lead; later chunks use the same audio timeline. An unfinished phrase carries a continuation flag through both runtimes so it does not gain an artificial full stop. No future paragraph text is synthesized in advance and no first-word recording is cached. Small chunks trade some prosodic context for earlier delivery. Slow inference can still cause gaps; batching deadlines do not bound model inference or physical speaker latency.

## Network behavior and privacy

The question is sent to Kural's `/api/chat` route and then to OpenRouter. The API key remains on the server, and the answer returns as text. The current implementation sends the new question without earlier conversation history.

Browser speech engines download runtime/model assets and generate audio locally. Imported packages come from the application's `public` assets; Hugo and hosted Qwen voices download their configured model assets. Answer phrases are passed locally to browser workers, not sent to an external voice API.

If Hugo's native service is configured, answer phrases additionally pass through `/api/tts` to that service for synthesis. Replay uses the locally generated WAV and does not make another chat or inference request. Model caching does not make the chat feature offline: generating new answers still requires OpenRouter connectivity.

## Measured results

### First-word Live Streaming: local native CPU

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

The complete Jasper paragraph had zero scheduling underruns in the measured native run. The WASM fallback still had gaps. See [conditions, full-stream results, raw measurements and reproduction](benchmark-results/live-stream-20260909/REPORT.md).


### Faster speech: paired 1.0x versus 1.2x comparison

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

At 1.2x, **1/40** measured requests completed below two seconds. The two-second requirement **remains unmet**. All 80 requests returned finite, non-silent PCM. This checks audio integrity, not pronunciation or subjective naturalness. See the [complete comparison, per-request timings and reproduction instructions](benchmark-results/speed-20260909/REPORT.md).

Model inference accounted for **98.9% of aggregate measured generation time** across both rates. Shorter speech helps reduce model work, but this run does not demonstrate faster generation for every voice: Jasper and Kiki had higher generation-time medians at 1.2x.

### Browser CPU latency work: local experiments, release gate not met

The **9 September 2026** browser CPU optimization experiments did **not** achieve complete warmed audio generation below two seconds. The source and measurements are published for review; they have not been deployed as a sub-two-second release.

The work adds isolation headers, configurable WASM threads with a one-thread fallback, per-stage timing, reproducible quantization experiments and a benchmark release gate. Screening covered one, two and four CPU threads, disabled thread-pool spinning, and two dynamic INT8 variants. The smaller selective INT8 model still missed the target; quantizing convolutions also caused invalid audio. The application retains the original FP32 model and one-thread default. No WebGPU was added.

Final production-build verification attempted five requests per voice after warmup. **39 requests completed, all above two seconds; Bella's final request timed out at 180 seconds.** The table retains that failure. Medians use completed requests only. The earlier and local runs occurred at different times on the same laptop, so differences are not a controlled speedup measurement. Both use the exact sentence shown below, the pinned FP32 model, public 1x and one CPU thread.

| Voice | Earlier deployed median (ms) | Local median, completed runs (ms) | Completed / attempted | Timeout |
|---|---:|---:|---:|---|
| Bella | 8,918 | 8,794 | 4 / 5 | 180 s |
| Jasper | 6,921 | 6,650 | 5 / 5 | None |
| Luna | 6,602 | 7,148 | 5 / 5 | None |
| Bruno | 7,165 | 7,194 | 5 / 5 | None |
| Rosie | 7,747 | 7,867 | 5 / 5 | None |
| Hugo | 6,779 | 6,083 | 5 / 5 | None |
| Kiki | 7,333 | 6,653 | 5 / 5 | None |
| Leo | 8,273 | 8,217 | 5 / 5 | None |

Read the [CPU experiment report and raw measurements](benchmark-results/cpu-latency-20260909/REPORT.md) for configurations, rejected candidates, timing variability and reproduction commands. These results do not establish a naturalness improvement or a reliable speedup. The deployed snapshot and its eight-voice measurements are recorded below.

### Native CPU feasibility: local measurements, deployment pending

An additional **9 September 2026** experiment ran the original Kural input and audio-shaping code with native ONNX Runtime CPU inference. **All 80 measured requests completed below two seconds locally**: ten requests per voice, eight native intra-op threads, one resident session, public 1x, the unchanged FP32 model, and the same sentence used in the browser table below. Browser/Node verification matched 120 input-tensor comparisons and 14 audio-shaping cases.

| Voice | Previous browser median | Native local median | Native local maximum | Native under 2 s |
| --- | ---: | ---: | ---: | ---: |
| Bella | 8.794 s* | 1.583 s | 1.893 s | 10/10 |
| Jasper | 6.650 s | 1.192 s | 1.430 s | 10/10 |
| Luna | 7.148 s | 1.239 s | 1.392 s | 10/10 |
| Bruno | 7.194 s | 1.334 s | 1.659 s | 10/10 |
| Rosie | 7.867 s | 1.426 s | 1.711 s | 10/10 |
| Hugo | 6.083 s | 1.101 s | 1.135 s | 10/10 |
| Kiki | 6.653 s | 1.205 s | 1.250 s | 10/10 |
| Leo | 8.217 s | 1.488 s | 1.546 s | 10/10 |

*The previous browser Bella median uses four completed requests; its fifth request timed out at 180 seconds. Other browser voices completed five requests each. The runtimes were measured at different times and thread counts, so the comparison does not isolate a runtime-only speedup.*

Native totals include text/phoneme preparation, local subprocess transport, inference, shaping and complete PCM assembly. They exclude startup/warmup, HTTP/internet transfer, codec encoding and playback. The slowest request left only **107 ms** under the target; **33/80** exceeded the proposed 1,300 ms inference budget. A 41-word passage took **4.623 s for Bella** and **3.406 s for Jasper** at the median.

**These are historical local feasibility measurements.** The subsequent HTTP prototype did not sustain the two-second constraint; see the latest API results below. The prototype now includes a resident native service, Vercel-compatible proxy, server worker and explicit browser fallback. The native prototype is not enabled on the public demo. WebGPU was evaluated separately in the report linked above. Read the [full native feasibility report and raw trials](benchmark-results/native-cpu-feasibility-20260909/REPORT.md).

### Native CPU API: implemented locally, release gate failed

The optional native service, frontend proxy, server worker and explicit on-device fallback are implemented. **The repeat verification completed 40/40 requests, but only 3/40 were under two seconds.** The earlier API run managed 29/40 under two seconds and also failed; its maximum was 12.055 seconds. The variation means the faster first-run medians are not a sustained-latency guarantee.

All voices use: **The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.** The API uses the unchanged FP32 model at public 1x, four native CPU threads with spinning disabled, a warmed resident session, five shuffled repetitions per voice and a production frontend on localhost. Total includes worker delivery, HTTP/proxy transport and full PCM decoding. Startup, playback/device latency, WAV export and the Auto-play delay are excluded.

| Voice | Earlier browser median | API rerun median | API rerun maximum | API rerun under 2 s |
| --- | ---: | ---: | ---: | ---: |
| Bella | 8.794 s | 4.617 s | 5.023 s | 0/5 |
| Jasper | 6.650 s | 3.791 s | 8.381 s | 0/5 |
| Luna | 7.148 s | 3.560 s | 4.515 s | 0/5 |
| Bruno | 7.194 s | 3.787 s | 4.435 s | 0/5 |
| Rosie | 7.867 s | 3.609 s | 4.718 s | 0/5 |
| Hugo | 6.083 s | 2.684 s | 3.619 s | 2/5 |
| Kiki | 6.653 s | 3.927 s | 5.297 s | 1/5 |
| Leo | 8.217 s | 4.412 s | 5.723 s | 0/5 |

The browser comparison is a historical one-thread run on the same machine; Bella completed 4/5 browser requests and timed out on the fifth. Measurements occurred at different times and thread counts, so this is not a controlled runtime speedup percentage. Localhost also excludes the real internet path.

The first run's slowest request spent 11.73 of 12.05 seconds in inference, with only 0.1 ms queue wait. This points to native execution as the dominant measured bottleneck. Input parity and valid audio passed; listening quality and target-host performance remain unverified. **The source and results are published for review; deployment remains blocked by the failed latency gate.** See the [full API report, concurrency results and retained evidence](benchmark-results/native-api-20260909/REPORT.md), or [run the service locally](voice-lab/native/README.md).

The following are recorded engineering observations from **8–9 September 2026**, not guarantees for every device or the current Auto-play interaction. The native and browser experiments use different runtimes and workloads and should not be presented as a single direct competition.

### Recorded browser pipeline at 1.0x: latency across all eight voices

Measured on **9 September 2026**, using this exact sentence for every voice:

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.

**Conditions:** production worker recorded from [commit `5e6049f`](https://github.com/Madan94/kural-tts/commit/5e6049f), pinned Nano 0.8 model, public speed **1x**, native **24 kHz** audio, **one WebAssembly CPU thread**, and **five measured runs per voice**. One shared model session was initialized, then each voice received one excluded warm-up on the same sentence. Voice order was shuffled in every round with seed `20260909`. All 40 measured requests invoked real inference directly, bypassing the page's replay cache; browser networking was disabled after initialization. This is a historical 1.0x snapshot; the current UI default is 1.2x.

The test ran in headless **Chromium 153.0.8010.12** on **Windows, Intel Core i5-1335U, 12 logical processors, about 16 GB RAM**. Vercel served the application assets; synthesis ran on the test laptop. Device activity and memory availability were not controlled, so the observed ranges are included.

| Voice | First PCM, median (ms) | Total synthesis, median (ms) | Total synthesis, min–max (ms) | Output duration, median (s) |
|---|---:|---:|---:|---:|
| Bella | 8,917 | 8,918 | 8,101–10,587 | 7.785 |
| Jasper | 6,921 | 6,921 | 6,141–8,108 | 5.615 |
| Luna | 6,597 | 6,602 | 6,477–6,918 | 5.835 |
| Bruno | 7,164 | 7,165 | 6,874–7,759 | 6.330 |
| Rosie | 7,746 | 7,747 | 7,540–8,261 | 7.280 |
| Hugo | 6,779 | 6,779 | 5,866–7,321 | 4.985 |
| Kiki | 7,333 | 7,333 | 6,679–9,741 | 5.940 |
| Leo | 8,273 | 8,273 | 8,099–12,636 | 7.200 |

**How to read the table:** first PCM is the elapsed time from sending a generation request to receiving its first processed audio chunk. Total synthesis ends when the complete waveform reaches the page. This sentence produces **one chunk for every voice**, so those two times are almost equal. Model download, initialization, warm-ups, the Auto-play debounce, playback/device delay, and WAV encoding are excluded. Initial engine loading and its built-in warm-up took **16.30 seconds** in this fresh browser session, separately from the per-voice warm-ups and timed trials.

Luna had the lowest median generation time in this run; this is not a universal voice ranking. Voices produce different durations, and public 1x retains the model's voice-specific speed priors (Hugo: 0.9; the others: 0.8). All median real-time factors were above 1 in this run: generating the sentence took longer than its output audio duration. Five runs on one sentence do not establish performance on other devices or texts, or a human-naturalness score. Compare these rows with each other; the historical experiments below use different workloads and conditions.

[Raw trials, warm-ups, environment, worker SHA-256, and summaries](benchmark-results/voices-20260909/benchmark.json) · [Reproducible benchmark script](voice-lab/scripts/benchmark-voices.mjs)

To repeat against the public deployment, run from `voice-lab/` after installing dependencies and Chromium:

```powershell
npx playwright install chromium
node scripts/benchmark-voices.mjs --url https://kural-tts.vercel.app --repeats 5 --output outputs/benchmarks/voices
```

Use `--url http://localhost:3000` to measure a running local version instead. A later deployment may contain a different worker; the script records its SHA-256 in `benchmark.json`. Keep the browser and device conditions comparable and inspect all trials rather than selecting the fastest run.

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
npx next typegen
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

The browser tests cover chat replies with real speech, replay, Stop, themes and responsive layout. The opt-in `voice-import.spec.ts` test copies a real ONNX package under a new folder and model filename, checks discovery without reloading, generates non-silent audio and verifies removal. See [its run command](voice-lab/docs/VOICE_PACKAGES.md). Cold model loading can take several minutes on a slow device or connection.

The measurement script saves `timings.json` and listening WAVs under ignored `voice-lab/test-results/performance/`. It measures the current worker. Historical before/after reproduction also requires the exact previous worker; a saved previous bundle is not shipped in a fresh clone. Do not invent a baseline from an arbitrary older version.

The automatic voice-discovery update passed **66 unit tests**, lint, TypeScript, both production build paths, and the real-model browser import test. That browser test verified a new folder and renamed ONNX file could produce non-silent audio and replay it. Functional checks verify behavior; they do not score naturalness.

### Optional native Python benchmark

Python is needed for the native library, baseline benchmark and optional native service; default browser mode does not require it. Python 3.12 was used for the recorded run. From the repository root on Windows:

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
│   │   ├── chat-stream.ts    OpenRouter deltas and answer segmentation
│   │   ├── voice-catalog.ts  Engine routing from discovered voice descriptors
│   │   ├── onnx-voice.worker.ts Shared imported KittenTTS 2 engine
│   │   ├── kitten-g2p.ts     Imported voices' English pronunciation
│   │   ├── tts.worker.ts     CPU worker entry point
│   │   ├── webgpu.worker.ts  Optional GPU worker entry point
│   │   ├── tts-engine.ts     Shared model loading, inference and CPU fallback
│   │   ├── text.ts           English normalization and phrase planning
│   │   ├── phonemes.ts       Punctuation-preserving phonemization
│   │   ├── prosody.ts        Silence guards, pauses, and audio ramps
│   │   ├── latest-job.ts     Serial queue with replaceable pending work
│   │   └── audio.ts          Float WAV encoding and metric helpers
│   ├── scripts/              Runtime staging, bundling, and measurement
│   ├── tests/                Unit tests and browser integration test
│   ├── docs/                 Detailed pipeline and evaluation evidence
│   └── public/               Voice packages, generated catalog/runtime, brand assets
├── kittentts/                Retained upstream Python library
├── tests/                    Upstream Python tests
├── benchmark-kitten.py       Native CPU benchmark entry point
├── benchmark-results/        Recorded reports, metrics, and sample audio
├── docs/UPSTREAM_README.md    Original upstream documentation snapshot
└── LICENSE                   Apache-2.0 license
```

The browser application is a normal directory in this repository: no submodule initialization is required. The web application does not call the retained Python package. Shipped browser voice packages are checked in under `voice-lab/public/`. Installed dependencies, virtual environments, generated catalogs, build output and local browser traces are ignored.

## Presentation guide

Use this sequence for a technical walkthrough:

1. **Problem:** speech interfaces should begin responding quickly, remain responsive during edits, and deliver understandable, well-paced speech.
2. **Architecture:** trace the question through the server and OpenRouter, then show how the streamed answer becomes local ONNX inputs, audio and playback.
3. **Optimization:** explain warm-session reuse, asset caching, phrase streaming, overlapping playback/generation, and cancellation. Distinguish earlier delivery from faster total computation.
4. **Natural delivery:** show a question, a contraction, a number, and a paragraph break. Explain preserved model cues and deterministic pause shaping without claiming new training.
5. **Demonstration:** wait for the voice, ask a question, hear the reply, replay it, stop another answer, and add a compatible folder to show automatic voice discovery.
6. **Evidence:** present the relevant benchmark configuration alongside its numbers, then explain what has not been established.
7. **Next evaluation:** test matched texts, voices, settings, devices, and system load; measure first audible output and playback gaps; collect blinded naturalness and pronunciation ratings from listeners.

**Suggested project description:** “Kural TTS brings KittenTTS Nano into the browser and improves the speech delivery pipeline through local inference, phrase streaming, punctuation-preserving preparation, and responsive cancellation. We measured earlier first audio in specific browser experiments, with blinded listening studies planned to assess naturalness.”

## Limitations and next steps

- The current preparation pipeline is English (`en-us`); multilingual and Tamil synthesis are not established by this implementation.
- Input is limited to 1,500 characters, with additional guards for unusually long words and phoneme sequences.
- CPU inference time and first-load memory requirements vary by device. Streaming can have gaps when generation falls behind playback.
- Chat currently sends only the new question; conversation-history context is not implemented.
- Stronger claims about emotion and human realism require controlled listening evidence. More expressive models or training would be separate model-development work.
- Quantization and CPU-thread experiments have not produced a candidate that passes the release gate. The optional native API likewise needs stable inference, host/network measurements and concurrent-load validation before deployment.

## Attribution and license

Kural TTS builds on [KittenML/KittenTTS](https://github.com/KittenML/KittenTTS) and retains the upstream Python source and Git history. The base Python checkout is commit `be5758500b731b8fc674acc62ea480d3022b7ebe`. The browser application's existing history is also retained when importing it into this repository.

See [LICENSE](LICENSE) and the browser [third-party notices](voice-lab/THIRD_PARTY.md). Model and voice assets are downloaded separately; their terms are documented by the [KittenTTS Nano model repository](https://huggingface.co/KittenML/kitten-tts-nano-0.8). Bundled component notices, including eSpeak NG, are retained under [voice-lab/public/licenses](voice-lab/public/licenses).

Further reading: [complete browser pipeline](voice-lab/docs/VOICE_PIPELINE.md), [ONNX Runtime Web performance guidance](https://onnxruntime.ai/docs/tutorials/web/performance-diagnosis.html), and [Web Worker documentation](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers).

## Qwen browser clones: Madhan and Kavi

The app supports Madhan-tuned and Kavi-tuned using their respective fine-tuned Qwen3-TTS 0.6B Q7 bundles and reference profiles. Speech runs in the browser through WebAssembly; OpenRouter still generates chat replies. The model and private voice packages stay on Hugging Face, outside Git. See [browser voice setup, deployment credentials, privacy, and validation](voice-lab/README.md#madhan-tuned-and-kavi-tuned-voices). These Qwen voices are separate from the historical F5 Madhan-6 benchmarks above.

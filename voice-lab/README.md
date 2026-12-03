# Kural TTS

Give your words a voice. Kural sends your question to OpenRouter, streams the answer into spoken phrases, and synthesizes them with the selected voice. Browser voices run on your device; Hugo can also use a configured native speech service.

This is the browser application inside [Madan94/kural-tts](https://github.com/Madan94/kural-tts). Read the [main project README](../README.md) for the complete technical presentation, architecture, optimization details, recorded benchmarks, and limitations. Clone the main repository once; this directory is not a Git submodule.

## Start on Windows

```powershell
git clone https://github.com/Madan94/kural-tts.git
cd kural-tts/voice-lab
npm ci
npm run dev
```

Use Node.js 22.13.0 or newer. If you already cloned the project, open a terminal in `voice-lab/` and start from `npm ci`.

Open the Local URL printed by the server, normally http://localhost:3000. Use a current Chrome or Edge browser. The first visit downloads approximately 60 MB of model files plus the browser runtime. Later visits reuse the model cache where browser storage is available.

Ask a question after the voice finishes loading. The answer arrives from OpenRouter and plays as speech. Use the voice badge to select a voice, Speech settings to adjust speed and output sample rate, and Stop to cancel. Completed answers have a replayable WAV recording. The model generates 24 kHz audio; higher output rates resample it without adding detail. GPU acceleration is available for the built-in KittenTTS 0.8 engine.

## Chat configuration

Create `voice-lab/.env.local` (ignored by Git):

```dotenv
OPENROUTER_API_KEY=your-openrouter-api-key
# Optional; this is the current default:
OPENROUTER_MODEL=google/gemini-3.1-flash-lite
```

Set these environment variables on your hosting provider for deployment. The API key remains on the server. The current chat request contains the new question and the system instruction, not prior conversation history. OpenRouter returns text; the selected speech engine generates the audio.

## How an OpenRouter response becomes voice

```text
Question → /api/chat → OpenRouter text stream → phrase queue
         → selected voice worker → phonemes and input tensors
         → ONNX Runtime → 24 kHz PCM → Web Audio → speakers
```

1. **Receive the answer.** [`app/api/chat/route.ts`](app/api/chat/route.ts) reads OpenRouter's SSE `delta.content` strings and forwards cleaned text as newline-delimited JSON. [`streamAnswer()`](lib/chat-stream.ts) reads those fragments in the browser. OpenRouter supplies the answer's words; it does not receive the ONNX model or generate audio.
2. **Make speakable phrases.** `AnswerSegmenter` accumulates fragments until a sentence, clause or length boundary is available. [`pumpLive()`](app/page.tsx) sends one phrase at a time to the selected worker. The whole answer need not finish before speech generation begins.
3. **Reuse the selected model.** Before accepting questions, [`onnx-voice.worker.ts`](lib/onnx-voice.worker.ts) loads the discovered package's metadata, model, styles and pronunciation dictionary. It configures ONNX Runtime Web's WASM assets under `/ort/`, creates a session with `executionProviders: ['wasm']` and `graphOptimizationLevel: 'all'`, and runs a short warm-up. The session stays loaded across phrases and answers; Cache Storage avoids repeated asset downloads when available.
4. **Prepare model inputs.** [`planText()`](lib/text.ts) expands numbers and other written expressions. [`KittenG2P`](lib/kitten-g2p.ts) converts English words to phonemes using Misaki, CMUdict and eSpeak fallback. The package vocabulary maps phonemes to token IDs, wrapped as `[0] + phoneme IDs + [10] + [0]`. A style row selected by token count supplies the voice conditioning.
5. **Run inference.** `session.run(feeds)` receives `input_ids` (int64, `[1, token_count]`), `style` (float32, `[1, 256]`) and `speed` (float32, `[1]`). The compatible KittenTTS 2 graph returns `waveform` and `durations`. The waveform is mono float32 PCM at 24 kHz; no separate vocoder service is called. Tensor resources are disposed after copying the audio, while the session remains warm.
6. **Shape and play audio.** The worker trims boundary frames, clamps samples, checks for silence, and uses [`shapePhrase()`](lib/prosody.ts) for fades and punctuation-dependent pauses. It transfers audio to the page. For these ONNX voices, the page uses completed phrase-request audio, builds an adaptive playback reserve, and schedules `AudioBufferSourceNode`s consecutively. Later phrases can be generated while earlier ones play.
7. **Keep a recording and handle Stop.** Completed audio pieces are joined into a float WAV, resampled to the selected output rate when necessary, and attached to the answer through a local Blob URL. Replay skips chat and inference. Stop aborts the text request, stops scheduled sound and cancels the worker job; stale job results are discarded.

The tensor convention above applies to **imported KittenTTS 2 packages**. Built-in Hugo uses its own KittenTTS 0.8 input preparation and supports an optional WebGPU provider or configured native service. Qwen voices use a separate browser runtime with live audio chunks. They share the answer-segmentation and playback structure, but not the ONNX package contract.

See the [full architecture and runtime explanation](../README.md#architecture), [pipeline guide](docs/VOICE_PIPELINE.md), and [package specification](docs/VOICE_PACKAGES.md).

## Add a voice without changing application code

Copy a compatible **KittenTTS 2 English** voice package into `public/<your-folder>/`. The package contains an ONNX model, `meta.json`, `style.bin`, and `lexicon.json`. `npm run dev` discovers additions, updates and removals automatically, and the open UI refreshes its voice list while idle. No per-voice worker or menu entry is needed.

If you have a training export instead of a browser package, run the importer from the Python environment containing NumPy and Misaki:

```sh
python scripts/import-voice.py --model /path/to/export --out public/my-voice --name "My Voice"
```

See [the voice package contract and deployment instructions](docs/VOICE_PACKAGES.md). An arbitrary ONNX graph alone is insufficient: model inputs, phoneme vocabulary and voice styles must match the supported engine. Production builds discover packages before bundling; redeploy after adding a folder to a hosted site.

Read [the OpenRouter-to-audio architecture](docs/VOICE_PIPELINE.md) before changing chat, voice routing, phrase scheduling, or playback.

## Madhan-tuned and Kavi-tuned voices

**Madhan-tuned** and **Kavi-tuned** are Qwen3-TTS 12Hz 0.6B Base checkpoints fine-tuned by Kural 4000. Each checkpoint is compiled into a Fusor Q7 bundle (every large matrix 7-bit, about 1.07 GB) and runs in the browser on the Fusor WebAssembly CPU runtime, with the voice's own reference recording and transcript. The first selection of a voice downloads its bundle from Hugging Face; the browser then keeps the parts in origin-private storage. Both voices support the playback speed control. Chat text still comes from the chat provider.

| Voice | Q7 bundle | Reference profile |
| --- | --- | --- |
| Madhan-tuned | [`Dijo-404/madhan-tts-finetuned/q7`](https://huggingface.co/Dijo-404/madhan-tts-finetuned/tree/2140bc6ed1a809e62b928f1b65d42565df245f1f/q7) at `2140bc6ed1a809e62b928f1b65d42565df245f1f` | [`Dijo-404/madhan-tts`](https://huggingface.co/Dijo-404/madhan-tts) at `1373b2e282f691eec2fa57e5c9bb9138d76d91ec` |
| Kavi-tuned | [`Dijo-404/kavi-tts-finetuned/q7`](https://huggingface.co/Dijo-404/kavi-tts-finetuned/tree/35de229e4a93e7d683bba9534ee0b8f9e85e566d/q7) at `35de229e4a93e7d683bba9534ee0b8f9e85e566d` | [`Dijo-404/kavi-tts`](https://huggingface.co/Dijo-404/kavi-tts) at `22c57bf75a629ca7087bfb869dc0d585dabbeabe` |

The bundles were compiled with `qwen3-tts compile` from [qwen3-tts-wasm](https://github.com/fusor-rs/qwen3-tts-wasm) `815d5bebf53ab83b4c4ee75b7461bbd14cb38f5d` (fusor-ai `33b1c20`), the same fusor-ai release as the runtime in `scripts/qwen-runtime.json`. Each `q7/manifest.json` names every part by its BLAKE3 hash, which the runtime checks while it loads. The same repositories hold the FP32 `model.safetensors` checkpoints.

**Madhan-tuned** replaces the earlier Madhan voices, and **Kavi-tuned** replaces the reference-only Kavi voice. Hugo, Jack, and Female Student retain their existing engines.

`npm run dev` and both build commands stage only the pinned 16 MB browser runtime automatically. Every runtime asset is verified against `scripts/qwen-runtime.json`.

### Run both voices from your own computer (Windows)

This setup keeps both Q7 bundles and both reference profiles on the laptop, so selecting a voice loads it from `localhost` instead of Hugging Face. You need Node.js 22.13.0 or newer, about 2.5 GB of free disk space, and a current Chrome or Edge. Setup itself downloads from GitHub, npm and Hugging Face. In PowerShell:

```powershell
git clone https://github.com/Madan94/kural-tts.git
cd kural-tts/voice-lab
npm ci
npm run qwen:setup -- --local
npm run local
```

Then open http://localhost:3000 and choose **Madhan-tuned** or **Kavi-tuned** from the voice menu.

`npm run qwen:setup -- --local` downloads and checks:

- the pinned browser runtime;
- both Q7 bundles, into `public/qwen-browser/model/madhan/` and `public/qwen-browser/model/kavi/`;
- both reference profiles, into `work/voices/`.

It then adds `KURAL_QWEN_BROWSER_REFERENCE` and `KURAL_QWEN_BROWSER_REFERENCE_2` to `.env.local` and keeps any lines that are already there. Running it again re-checks every file and downloads only what is missing or damaged.

Use `npm run local`, not `npm run dev`. `npm run local` builds the app and starts the Node-based Next.js server, which can read the local profile files; the build takes about a minute. Open the app through `localhost` or `127.0.0.1`: local profiles are served only to loopback, same-origin pages. Chat answers still need `OPENROUTER_API_KEY` in `.env.local` and an internet connection; speech does not.

### Hosted configuration

Both voices are on by default, with no Vercel settings needed; set `KURAL_QWEN_BROWSER_HOSTED=0` to turn them off. The server fetches each pinned public `reference.json` anonymously and checks its exact byte length and SHA-256 before serving it as same-origin JSON without caching. `OPENROUTER_API_KEY` remains the credential for chat.

The public voice packages include the reference recordings and transcripts used by the browser. See the individual model cards for model and reference usage terms.

For hosted-mode testing, copy `.env.example` to `.env.local`. To override a profile, set `KURAL_QWEN_MADHAN_PROFILE` or `KURAL_QWEN_KAVI_PROFILE` to an absolute server file path or signed HTTPS URL; the server still checks the exact profile hash. File overrides need the Node-based server, `npm run local`.

`KURAL_QWEN_BROWSER_REFERENCE` (Madhan-tuned) and `KURAL_QWEN_BROWSER_REFERENCE_2` (Kavi-tuned) switch a voice to local mode on loopback: the local profile file and the locally staged bundle.

Streaming uses a 2.56-second initial audio reserve and groups short replies to avoid a gap after a short greeting. That reserve is based on the tested laptop, not a guarantee for all visitors. Browser likeness, pace, and physical playback still require listening review.

Validation: `npm run check`, `npm run build:vercel`, and `npm run build`. With a running hosted-mode app, run the real-model browser check (mocked chat, no synthesis API calls):

```sh
TEST_QWEN=1 TEST_BASE_URL=http://127.0.0.1:3006 npx playwright test tests/browser/qwen.spec.ts
```

## Jack voice

Click the voice name (**Hugo**) in the header and choose **Jack**. Jack is the fine-tuned KittenTTS 2 nano voice trained in the sibling `jack-tts` project, and like Hugo it runs entirely in your browser: no server or API call is involved. The first switch downloads about 43 MB from `public/jack/`; later visits reuse the browser cache.

KittenTTS 2 reads a different phoneme alphabet from the built-in model, so imported packages share a separate front end in `lib/kitten-g2p.ts`, a TypeScript port of the one it was trained with: misaki's US lexicon and its stress and suffix rules, then CMUdict, then espeak for unknown words. `lib/onnx-voice.worker.ts` runs the int8 ONNX graph with ONNX Runtime Web and shapes phrases the same way as the other voices.

`public/jack/` is generated from a jack-tts export. After re-training or re-exporting Jack, refresh it from `voice-lab/`:

```powershell
..\..\jack-tts\.venv\Scripts\python.exe scripts\import-voice.py --model ..\..\jack-tts\exports\jack-nano --out public\jack --name Jack
```

## Female Student voice

Choose **Female Student** in the voice menu. It is a KittenTTS 2 nano voice fine-tuned with `SelectiveFineTunePipeline` (TTS-Training), shipped as the **fp32** ONNX graph, and it runs in the browser through the same worker as Jack (`/engine/onnx-voice.worker.js?folder=female-student&…`). The first switch downloads about 75 MB from `public/female-student/`. Refresh it from `voice-lab/` after re-exporting:

```powershell
..\..\TTS-Training\.venv\Scripts\python.exe scripts\import-voice.py --model ..\..\SelectiveFineTunePipeline\final-output\female-student\model-fp32 --out public\female-student --onnx-name female-student.onnx
```

## Deploy on Vercel

Import `Madan94/kural-tts` in Vercel and select `voice-lab` as the **Root Directory**. The included `vercel.json` selects Next.js, installs with `npm ci`, and runs `npm run build:vercel`. Browser mode requires no application environment variables or inference API keys. The optional [native service guide](native/README.md) describes the separate persistent CPU process and private server configuration; the current native candidate is not approved by its latency gate.

Automatic deployments from `main` are disabled in `vercel.json` using `git.deploymentEnabled.main: false`. Releases use an explicitly authorized CLI deployment. From the linked repository root, run `vercel deploy --prod --yes`; the Vercel project's Root Directory is `voice-lab`. CPU remains the default and the native service stays disabled. See [Vercel's Git configuration](https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled).

The Vercel build stages the speech worker and ONNX runtime, then builds the existing interface with Next.js. The default `npm run dev`, `npm run build`, and `npm start` commands retain the original vinext/Sites workflow.

To validate the Vercel build locally:

```powershell
npm run build:vercel
npx next start
```

## Checks

```powershell
npm test
npx next typegen
npx tsc --noEmit
npm run lint
npm run build
```

`npm run test:browser` drives a real browser against a running `npm run dev`. `tests/browser/chat.spec.ts` supplies controlled chat responses and runs real browser speech, so it does not require a live OpenRouter key. It checks recording/replay, cancellation and recovery after a chat failure. These checks do not guarantee gap-free playback on every device.

The opt-in `tests/browser/voice-import.spec.ts` copies a real voice package under a new folder and ONNX filename, verifies discovery without reloading, generates non-silent audio, checks replay, and removes the package. See [the discovery test command](docs/VOICE_PACKAGES.md).

Next.js and vinext both generate route declarations in `.next/types`. Running `next typegen` before the standalone TypeScript check refreshes the Next.js declarations after switching build paths.

With the server running, test model loading, audio generation, replay, theme, cancellation, and responsive layout:

```powershell
npx playwright install chromium
npm run test:browser -- --output=test-results/browser
```

Browser checks require an internet connection for the real model and can take several minutes on a cold cache. The test runner clears only ignored `test-results/browser/`; named exports from older tests also use `test-results/`. Benchmark evidence uses `outputs/benchmarks/` so test-runner cleanup cannot remove it.

For the main browser UI test, `KURAL_TEST_MODEL_DIR` can explicitly select a directory containing the pinned ONNX model and `voices.npz`. Their SHA-256 hashes are checked before test routes supply the files. This still executes real WASM synthesis, but it does not validate live Hugging Face downloads; run without this variable for that check.

To compare the previous 1.0x rate against the new 1.2x default in one warmed worker, run the following against a production server:

```powershell
node scripts/benchmark-voices.mjs --url http://localhost:3000 --speed 1 --compare-speed 1.2 --repeats 5 --threads 1 --profile --output outputs/benchmarks/speed-comparison --enforce-gate
```

The harness alternates rate order for each voice and records every request, audio duration and generation time. Add `--model-dir` with the pinned snapshot directory to use hash-verified local model files. The default single-rate benchmark still uses 1.0x unless `--speed` is supplied. See the [all-voice comparison and raw evidence](../benchmark-results/speed-20260909/REPORT.md); a failed latency gate is preserved and exits with code 2.

## Implementation

The local CPU latency experiments have **not** passed the two-second release gate. They add isolation headers and benchmark-only thread selection, profiling and model overrides while retaining the original FP32 model and one-thread application default. See the [measured experiment report](../benchmark-results/cpu-latency-20260909/REPORT.md). None of the quantized candidates is selected for deployment.

The earlier [native CPU feasibility study](../benchmark-results/native-cpu-feasibility-20260909/REPORT.md) completed all 80 local requests below two seconds using eight native threads. The subsequent [native API implementation and measurements](../benchmark-results/native-api-20260909/REPORT.md) add HTTP transport and a browser-to-service path, but fail the latency gate. Historical feasibility results do not override those failures. See [native/README.md](native/README.md) for startup, private configuration, protocol, cancellation and reproduction commands.

- `app/page.tsx`: demo interface, state, streaming playback, resampling, and download.
- `app/globals.css`: Kural branding, responsive styling, and dark theme.
- `lib/tts.worker.ts` and `lib/webgpu.worker.ts`: CPU and GPU runtime entry points.
- `lib/tts-engine.ts`: shared cached model loading, phonemization, inference, audio validation and CPU fallback.
- `scripts/benchmark-webgpu.mjs`: paired real-model CPU/GPU measurements, GPU dispatch audit and recovery checks.
- `lib/speech-inputs.ts`: shared phonemization, token tensors and voice embeddings for both runtimes.
- `lib/native.worker.ts`: server-mode requests, complete PCM validation and cancellation.
- `app/api/tts/route.ts`: runtime selection and same-origin proxy with private backend credentials.
- `native/`: resident CPU engine, bounded synthesis queue and HTTP service.
- `lib/runtime.ts`: CPU-thread capability checks and the conservative one-thread default.
- `lib/text.ts`: English normalization and phrase planning.
- `lib/audio.ts`: float WAV encoding and retained analysis helpers.
- `lib/prosody.ts`: guarded silence trimming, punctuation-aware pauses, and edge smoothing.
- `lib/phonemes.ts`: local phonemization that preserves punctuation in model input.
- `lib/latest-job.ts`: serial inference with only the latest pending edit retained.
- `lib/live-stream.ts`: built-in paragraph, word timing, and an ordered phrase queue for the Live Streaming demo.
- `scripts/benchmark-voices.mjs`: repeatable complete-generation measurements and the two-second latency gate.
- `scripts/benchmark-native.mjs`: native CPU feasibility measurements with model/input hashes, all trial timings and configurable threads.
- `scripts/native-pipeline.mjs`: compiles shared application inputs and shaping for parity and benchmark comparisons.
- `scripts/native-inference-host.py`: private persistent ONNX Runtime CPU subprocess shared by the native service and benchmark.
- `scripts/benchmark-native-http.mjs`: complete HTTP/audio latency and concurrent-load measurements, retaining errors as failed trials.
- `scripts/verify-native-parity.mjs`: browser/Node tensor and audio-shaping parity checks.
- `scripts/quantize-model.py`: reproducible local quantization experiments; does not change the application's model.

`predev` and `prebuild` stage the ONNX runtime and bundle the worker. After changing worker code with the dev server running, execute `node scripts/build-engine.mjs` and reload the page.

The pinned KittenTTS Nano 0.8 model uses revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Kural TTS is the platform name; the underlying model remains KittenTTS. In browser mode, text and generated audio stay on your device and model files download from Hugging Face. In server mode, text and audio travel through the frontend proxy and configured native service. See [THIRD_PARTY.md](THIRD_PARTY.md) for component notices.

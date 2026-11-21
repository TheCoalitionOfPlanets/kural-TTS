# Kural TTS

Give your words a voice. A focused, single-card text-to-speech interface with warm ivory, forest green, and terracotta styling. By default, the model loads automatically in your browser and speech runs on your device. An optional native CPU service is available for local evaluation; its latency release gate has not passed.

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

Enter English text, choose one of eight voices, set the speaking speed, and select **Play**. Audio starts as phrases become available. **Stop** cancels generation or playback. **Download Audio** saves the generated WAV. Changing text, voice, or speed disables an outdated download until fresh audio is generated.

All eight voices start at **1.2x** for faster speech, and switching voices keeps the selected speed. Use **1.0x** for the previous speaking rate. The slider still supports 0.5x–2x. This controls the model's predicted durations: shorter audio can require less synthesis work, but latency does not fall in exact proportion to the speed setting.

The model generates at 24 kHz. The 44.1 kHz and 48 kHz settings resample output for playback and export; they do not increase the model's original audio detail. Speed controls model generation rather than pitch-shifting saved audio. Playback of unchanged text, voice, and speed reuses the completed clip.

Copy text with the upper-right icon. The moon/sun button switches between light and dark mode. Enable **Use GPU acceleration (experimental)** below the playback controls to try WebGPU. The app displays **GPU acceleration active** or **Using CPU fallback**. CPU remains the default; changing the backend stops playback and clears the previous clip. Switching backends may fetch runtime assets, so do it while online. Once the selected engine is ready, synthesis and WAV export work without networking.

WebGPU has been tested locally on Intel Iris Xe graphics with Chrome. It uses the original FP32 model and shared speech pipeline; speed and startup overhead vary by device. Read the [CPU/GPU benchmark tables and recovery checks](../benchmark-results/webgpu-20260909/REPORT.md).

Turn on **Auto-play** below the text box to hear the current text after a 700 ms typing pause, followed by model generation time. The text box remains editable during speech. New edits stop old audio and replace pending speech; clearing the text or turning the toggle off cancels it. Input-method composition finishes before synthesis begins. Auto-play starts off on each visit and enabling it arms the next edit. The model stays loaded when you stop or edit.

Select **Live Streaming** inside the text box to type a sample paragraph word by word. Its first word starts fresh synthesis immediately. Later text streams as short phrases, normally flushed at punctuation, four words, or a 300 ms deadline when the worker is free. When audio is already queued, adaptive batching can wait for eight words or up to 1,200 ms of context; it shortens that wait as playback headroom falls. The first audio plays without an initial buffer; later chunks are scheduled consecutively. It uses your selected voice and speed. A 24-word backlog pauses typing under slow inference. **Stop streaming** or **Stop** cancels typing and queued speech. The completed stream supports replay and WAV download. It switches Auto-play off and temporarily locks editing and voice settings. This simulates incoming text locally; it is not an LLM connection. Small chunks reduce context, and a slow engine can still cause playback gaps.

Speech delivery now preserves sentence context, quoted questions, and paragraph pauses, with gentle audio joins and safer quiet endings. Read [how the complete browser pipeline works](docs/VOICE_PIPELINE.md), including network requests, latency tradeoffs, and the limits of naturalness improvements without retraining.

## Ask AI

The **Ask AI** button sends whatever is in the text box to [Groq](https://groq.com) and speaks the answer while it is still being written. Words are cut into phrases at real punctuation as they arrive, each phrase is synthesised by the same on-device engine, and the clips are scheduled back to back so the answer plays as one continuous voice. The live transcript reveals each phrase in step with the audio, and the speaker button under a finished answer replays its recording without running the model again.

Create `voice-lab/.env.local` (already ignored by Git and by `.vercelignore`):

```powershell
GROQ_API_KEY=your-groq-api-key
```

`GROQ_MODEL` optionally selects a different chat model; the default is `openai/gpt-oss-120b`. Without a key the button reports that the assistant is not configured and the rest of the app is unaffected. On Vercel, add `GROQ_API_KEY` as a project environment variable.

## Madhan voice

Choose **Madhan** in the header voice menu to use the trained Madhan-6 F5 voice. It runs in the browser and downloads about **740 MB from Hugging Face** when selected; the weights are kept outside Vercel. Hardware WebGPU with float16 support is required. It is experimental and can be slow: one Intel laptop generated a 2.14-second sample in 31.3 seconds. Original weights and recording remain private; converted voice assets are public. See [Madhan setup, validation, and model terms](docs/MADHAN.md).

A configured local Qwen profile takes priority. Set `KURAL_QWEN_BROWSER_REFERENCE` to the private profile prepared by sibling `kural-4000/tools/stage_browser_clone.py` and run Kural on loopback. In this mode, Madhan loads the Qwen 0.6B Q7 bundle into a WebAssembly worker and generates speech in the browser. The first load reads about 1.07 GB of model assets. OpenRouter still provides the chat text.

Set `KURAL_QWEN_BROWSER_REFERENCE_2` to a second private profile to add **Kavi** to the local menu. The two voices share the same cached model weights.

## Jack voice

Click the voice name (**Hugo**) in the header and choose **Jack**. Jack is the fine-tuned KittenTTS 2 nano voice trained in the sibling `jack-tts` project, and like Hugo it runs entirely in your browser: no server or API call is involved. The first switch downloads about 43 MB from `public/jack/`; later visits reuse the browser cache.

KittenTTS 2 reads a different phoneme alphabet from the built-in model, so Jack has its own front end in `lib/jack-g2p.ts`, a TypeScript port of the one it was trained with: misaki's US lexicon and its stress and suffix rules, then CMUdict, then espeak for unknown words. `lib/jack.worker.ts` runs the int8 ONNX graph with ONNX Runtime Web and shapes phrases the same way as the other voices.

`public/jack/` is generated from a jack-tts export. After re-training or re-exporting Jack, refresh it from `voice-lab/`:

```powershell
..\..\jack-tts\.venv\Scripts\python.exe scripts\import-jack.py --model ..\..\jack-tts\exports\jack-nano
```

## Female Student voice

Choose **Female Student** in the voice menu. It is a KittenTTS 2 nano voice fine-tuned with `SelectiveFineTunePipeline` (TTS-Training), shipped as the **fp32** ONNX graph, and it runs in the browser through the same worker as Jack (`/engine/jack.worker.js?voice=female-student`). The first switch downloads about 75 MB from `public/female-student/`. Refresh it from `voice-lab/` after re-exporting:

```powershell
..\..\TTS-Training\.venv\Scripts\python.exe scripts\import-jack.py --model ..\..\SelectiveFineTunePipeline\final-output\female-student\model-fp32 --out public\female-student --onnx-name female-student.onnx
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

`npm run test:browser` drives a real browser against a running `npm run dev`. `tests/browser/chat.spec.ts` covers Ask AI and needs `GROQ_API_KEY` in `voice-lab/.env.local`; it checks that the answer is synthesised phrase by phrase, that the scheduled clips leave no silence between them, and that stopping an answer leaves nothing behind for the next question.

Next.js and vinext both generate route declarations in `.next/types`. Running `next typegen` before the standalone TypeScript check refreshes the Next.js declarations after switching build paths.

With the server running, test actual model loading, audio generation, resampled WAV export, clipboard, theme, cancellation, and responsive layout:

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

## Madhan and Kavi browser voices (Qwen)

**Madhan** and **Kavi** use the same Qwen3-TTS 12Hz 0.6B Base Q7 model with separate reference recordings and exact transcripts. Neither selected voice uses fine-tuned weights. The earlier Madhan-6 F5 model remains the unconfigured fallback; Hugo, Jack, and Female Student retain their existing engines.

The 1.068 GB model stays outside Git and the Vercel deployment bundle. Hosted browsers download the pinned public Fusor bundle and cache its parts in browser storage. Speech synthesis runs on the visitor's CPU through WebAssembly; chat prompts still go to OpenRouter. The first model download on the deployed site depends on internet speed. Earlier 5.06-second loads used laptop-local files and do not represent an uncached internet download.

`npm run dev` and both build commands stage only the pinned 16 MB browser runtime automatically. Every runtime asset is verified against `scripts/qwen-runtime.json`; the model runtime verifies weight-part sizes and BLAKE3 hashes. To stage model weights locally as well, run:

```sh
npm run qwen:setup -- --local
```

### Hosted configuration

Set `KURAL_QWEN_MADHAN_PROFILE` and `KURAL_QWEN_KAVI_PROFILE` to the two approved `reference.json` files. Each value can be an absolute path available to the server or a signed HTTPS URL from a private store. On Vercel, use signed URLs unless the files are available to the server runtime. Store the values in the server environment and keep the existing `OPENROUTER_API_KEY`. `vercel.json` enables `KURAL_QWEN_BROWSER_HOSTED=1`. Redeploy after saving the environment settings.

| Voice | Private package | Pinned revision |
| --- | --- | --- |
| Madhan | [Dijo-404/madhan-tts](https://huggingface.co/Dijo-404/madhan-tts) | `8bf909898e71b83ba169eaa3f093762c85d38ad9` |
| Kavi | [Dijo-404/kavi-tts](https://huggingface.co/Dijo-404/kavi-tts) | `a97470c29a9e45206cd9331bb09b0f7fc304b840` |

The app downloads the [shared public Fusor Q7 weights](https://huggingface.co/fusorlabs/qwen3-tts-12hz-0.6b-base-web) once per browser cache. The server checks each configured profile's exact byte length and SHA-256 before serving it as same-origin JSON without caching. File paths, signed URLs, and credentials stay server-side. Existing deployments can still use `HF_TOKEN` as a fallback for any voice without a configured profile source.

**Browser inference requires sending the reference recording and transcript to the visitor's browser. Visitors can inspect or save that data, even though the HF repositories remain private.** Original reference files are not committed to Git or staged under `public/`.

For local testing without an HF token, copy `.env.example` to `.env.local` and set both profile variables to your private local files. Use the Node-based Next.js server for filesystem profiles:

```sh
npm run predev
npx next dev --webpack
```

The private packages can be downloaded through the Hugging Face website while signed in. For custom enrollment on loopback with locally staged weights, use `KURAL_QWEN_BROWSER_REFERENCE` and `KURAL_QWEN_BROWSER_REFERENCE_2`.

Both Qwen voices enforce natural pace. Streaming uses a 2.56-second initial audio reserve and groups short replies to avoid a gap after a short greeting. That reserve is based on the tested laptop, not a guarantee for all visitors. Browser likeness, pace, and physical playback still require listening review.

Validation: `npm run check`, `npm run build:vercel`, and `npm run build`. With a running hosted-mode app and access to the profiles, run the real-model browser check (mocked chat, no synthesis API calls):

```sh
TEST_QWEN=1 TEST_BASE_URL=http://127.0.0.1:3006 npx playwright test tests/browser/qwen.spec.ts
```

## Personal English voice from Kural 4000

The accepted local voice uses a native Qwen 0.6B Base model, INT8 Talker/Code Predictor, the original FP32 decoder, and the full reference profile. Start the private CPU service using the sibling `kural-4000/native/serve_cpu.sh` launcher, then configure `voice-lab/.env.local`:

```dotenv
KURAL_CLONE_URL=http://127.0.0.1:8767/
```

Restart Kural and select **Madhan**. Speech streams progressively at the approved natural pace. Existing chat credentials and other voices are preserved. A configured service outage is reported explicitly rather than silently changing the voice. Remove the clone URL to return to the existing Madhan configuration.

The CPU service binds loopback only. Remote services require HTTPS and a bearer token via `KURAL_CLONE_TOKEN`; an SSH tunnel can use a local URL. Build pins, private profile handling, measured latency, and limitations are documented in `../kural-4000/docs/native-kural-integration.md` relative to the repository root. Speaker cosine does not establish a 95% identity score.

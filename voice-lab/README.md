# Kural TTS

Give your words a voice. A focused, single-card text-to-speech interface with warm ivory, forest green, and terracotta styling. The model loads automatically in your browser; speech runs on your device with no Python server or API key.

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

The model generates at 24 kHz. The 44.1 kHz and 48 kHz settings resample output for playback and export; they do not increase the model's original audio detail. Speed controls model generation rather than pitch-shifting saved audio. Playback of unchanged text, voice, and speed reuses the completed clip.

Copy text with the upper-right icon. The moon/sun button switches between light and dark mode. There are no comparison panels, benchmark controls, or WebGPU options.

Turn on **Auto-play** below the text box to hear the current text after a 700 ms typing pause, followed by model generation time. The text box remains editable during speech. New edits stop old audio and replace pending speech; clearing the text or turning the toggle off cancels it. Input-method composition finishes before synthesis begins. Auto-play starts off on each visit and enabling it arms the next edit. The model stays loaded when you stop or edit.

Speech delivery now preserves sentence context, quoted questions, and paragraph pauses, with gentle audio joins and safer quiet endings. Read [how the complete browser pipeline works](docs/VOICE_PIPELINE.md), including network requests, latency tradeoffs, and the limits of naturalness improvements without retraining.

## Deploy on Vercel

Import `Madan94/kural-tts` in Vercel and select `voice-lab` as the **Root Directory**. The included `vercel.json` selects Next.js, installs with `npm ci`, and runs `npm run build:vercel`. No application environment variables or inference API keys are required.

The Vercel build stages the speech worker and ONNX runtime, then builds the existing interface with Next.js. The default `npm run dev`, `npm run build`, and `npm start` commands retain the original vinext/Sites workflow.

To validate the Vercel build locally:

```powershell
npm run build:vercel
npx next start
```

## Checks

```powershell
npm test
npx tsc --noEmit
npm run lint
npm run build
```

With the server running, test actual model loading, audio generation, resampled WAV export, clipboard, theme, cancellation, and responsive layout:

```powershell
npx playwright install chromium
npm run test:browser -- --output=test-results/browser
```

Browser checks require an internet connection for the real model and can take several minutes on a cold cache. Artifacts are saved in ignored `test-results/`.

## Implementation

- `app/page.tsx`: demo interface, state, streaming playback, resampling, and download.
- `app/globals.css`: Kural branding, responsive styling, and dark theme.
- `lib/tts.worker.ts`: cached model download, phonemization, and WebAssembly CPU inference in a dedicated worker.
- `lib/text.ts`: English normalization and phrase planning.
- `lib/audio.ts`: float WAV encoding and retained analysis helpers.
- `lib/prosody.ts`: guarded silence trimming, punctuation-aware pauses, and edge smoothing.
- `lib/phonemes.ts`: local phonemization that preserves punctuation in model input.
- `lib/latest-job.ts`: serial inference with only the latest pending edit retained.

`predev` and `prebuild` stage the ONNX runtime and bundle the worker. After changing worker code with the dev server running, execute `node scripts/build-engine.mjs` and reload the page.

The pinned KittenTTS Nano 0.8 model uses revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Kural TTS is the platform name; the underlying model remains KittenTTS. Text and generated audio stay on your device. Model files download from Hugging Face. See [THIRD_PARTY.md](THIRD_PARTY.md) for component notices.

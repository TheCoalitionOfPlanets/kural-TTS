<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Core application behavior

Preserve the OpenRouter-to-speech flow: the server's `/api/chat` streams text deltas; the browser segments the answer into phrases, sends them to the selected engine, queues generated PCM through Web Audio, and assembles a replayable WAV. OpenRouter supplies text, not audio. See `docs/VOICE_PIPELINE.md`.

Local voices are discovered from compatible `public/<folder>/` packages. Use the generated catalog and shared `lib/onnx-voice.worker.ts`; do not add voice-name branches, menu constants, or per-voice workers. See `docs/VOICE_PACKAGES.md` for the contract and development/build discovery lifecycle. Preserve existing built-in, native and Qwen engine paths.

# How Kural TTS turns an OpenRouter answer into speech

This is the core application behavior. Voice discovery selects a synthesis engine; it does not change the chat, segmentation, playback or recording pipeline.

```mermaid
flowchart TD
    A[Question in the browser] --> B[POST /api/chat]
    B --> C[OpenRouter text generation]
    C --> D[SSE text fragments]
    D --> E[Server forwards NDJSON deltas]
    E --> F[AnswerSegmenter makes phrases]
    F --> G[pumpLive sends one phrase to the selected worker]
    G --> H[Text preparation and model inference]
    H --> I[24 kHz float PCM]
    I --> J[Audio reserve and Web Audio scheduling]
    J --> K[Speakers and synchronized transcript]
    I --> L[Joined WAV for replay]
```

## Loading a voice

`lib/use-voice-catalog.ts` reads `/voices.json`, generated from local voice packages and configured built-in/hosted voices. Selection uses stable IDs; labels are display text. A catalog refresh preserves unchanged engine objects so discovering another folder does not restart the active model. Refresh is deferred while an answer is generating or playing.

`lib/voice-catalog.ts` routes by engine:

| Engine | Worker and assets |
| --- | --- |
| `kitten-tts-2` | `onnx-voice.worker.js`, package metadata/model/styles/dictionary from `public/<folder>/` |
| `kitten-tts-0.8` | `tts.worker.js` or `webgpu.worker.js`, pinned Hugging Face model and `voices.npz`; optional `native.worker.js` via `/api/tts` |
| `qwen` | `qwen-browser.worker.js`, hosted Q7 bundle and reference profile configured through `/api/clone` |

Each engine loads and warms up before enabling the composer. Imported packages run in a browser Web Worker using ONNX Runtime WebAssembly CPU. The worker URL carries the package folder and content revision; model identity never depends on the display name. Model bytes may be cached, but a live inference session is recreated after switching voices or reloading the page.

See [the package contract](VOICE_PACKAGES.md) before adding another model architecture. Shared engine constants encode the model contract; they cannot be inferred reliably from an arbitrary ONNX filename.

## Question and streamed answer

`ask()` in `app/page.tsx` creates a job ID, user/assistant messages and a speech session. `streamAnswer()` in `lib/chat-stream.ts` posts `{prompt}` to `/api/chat`. The request contains the new question only; visible earlier messages are not currently sent as conversation history.

`app/api/chat/route.ts` keeps `OPENROUTER_API_KEY` on the server, validates the request and contacts OpenRouter's chat-completions endpoint. `OPENROUTER_MODEL` overrides the configured default `google/gemini-3.1-flash-lite`. The system instruction asks for concise conversational English with normal punctuation and no Markdown. The request enables streaming with a 512-token limit.

OpenRouter supplies text, not voice audio. Its SSE `choices[0].delta.content` strings pass through light formatting cleanup. The route emits newline-delimited JSON `{delta: "..."}`, followed by `{done: true}`. Truncated or failed responses produce an error rather than a successful completion marker. A fragment may contain part of a word; it is not an inference request by itself.

`AnswerSegmenter` accumulates fragments, prefers sentence/clause punctuation, and forces bounded splits for long unpunctuated passages. The first normal-engine phrase is short for lower startup delay. Qwen uses longer initial/later phrase thresholds to reduce repeated reference prefill. Finishing the stream flushes the remaining words. Phrase offsets stay tied to the original answer for transcript playback.

## Phrase scheduling and inference

`pumpLive()` sends one `generate` message at a time with job ID, phrase text, speaker ID, speed and a continuation flag. Once the worker completes it, the next phrase begins. New response text, inference and already-queued playback can overlap.

For imported KittenTTS 2 packages, `lib/onnx-voice.worker.ts` performs:

1. `planText(..., 'enhanced', continuation)` in `lib/text.ts` expands numbers, currency, dates, units and abbreviations, and plans punctuation-aware phrases.
2. `KittenG2P` in `lib/kitten-g2p.ts` converts English words into the training phoneme alphabet using Misaki dictionaries and rules, CMUdict, then eSpeak fallback. Browser context heuristics approximate the original part-of-speech rules.
3. The worker folds unsupported phoneme marks, maps symbols through package `vocab`, and splits long phoneme sequences at spaces.
4. It builds int64 `input_ids` with `[0] + phoneme IDs + [10] + [0]`, float32 `style` with shape `[1,256]` from the token-count-selected style row, and float32 `speed` with shape `[1]`.
5. `session.run(feeds)` produces `waveform` and `durations`. The worker trims boundary frames, clamps samples, rejects silent output and applies short fades. The ONNX graph supplies the waveform; there is no separate vocoder HTTP service.
6. `shapePhrase()` in `lib/prosody.ts` adjusts near-silent edges, preserves onset/tail guards, inserts punctuation-dependent pauses and uses 5 ms fades at joins.
7. The worker transfers audio through `chunk` and `complete` messages. The UI currently consumes completed request audio for Kitten voices; live `chunk` playback is used for engines reporting `streaming`, such as Qwen.

Built-in KittenTTS 0.8 uses its own phoneme and style preparation in `lib/speech-inputs.ts`, including voice-specific embeddings from `voices.npz`. Its CPU and optional GPU workers share `lib/tts-engine.ts`. These conventions differ from KittenTTS 2 and must remain separate engine adapters.

## Playback, recording and cancellation

For normal ONNX voices, the page holds completed phrases until its adaptive audio reserve is sufficient or generation finishes. Qwen uses separate reserve, phrase-combination and tempo logic based on measured generation speed. Buffering reduces gaps but cannot guarantee uninterrupted playback when inference is slower than real time.

`queueAudio()` creates a mono `AudioBuffer` at 24 kHz, connects an `AudioBufferSourceNode` to the output, and schedules it after the last queued buffer. Word/phrase cues drive transcript reveal. These cues are playback estimates, not model-provided word alignments.

All completed PCM pieces are retained and joined. `audioFile()` resamples when the requested output rate differs from 24 kHz and `lib/audio.ts` writes an IEEE float WAV. A browser Blob URL attaches it to the answer for replay without running inference again. Increasing output rate does not create new model detail.

Stop aborts the answer request, stops scheduled audio and sends the worker a cancellation message. Job IDs and `LatestJobQueue` suppress stale outputs. Synchronous WASM inference may finish its current computation before processing cancellation; its obsolete audio is not played. Switching voices terminates the old worker and loads the newly selected engine.

## Network boundaries

| Request | Data |
| --- | --- |
| `GET /voices.json`, package/model/runtime downloads | Model and configuration assets; no user question |
| Browser `POST /api/chat` and server OpenRouter request | User question, system instruction; streamed answer text returned |
| Browser worker messages and Web Audio | Local phrase text and audio for browser engines |
| `POST /api/tts`, only in configured native mode | Answer phrases sent to the native service; audio returned |
| `GET /api/clone` and Qwen bundle/profile downloads | Qwen configuration, model and reference data |

Browser synthesis does not send answer phrases to an external voice API. Chat still requires the server/OpenRouter connection. Replay uses the locally generated recording. Model cache availability does not make the entire chat application offline.

## Validation

`npm test` covers streamed response handling, phrase boundaries, cancellation, normalization, audio shaping, native proxy behavior and package discovery. `npm run lint` and `npm run typecheck` validate the implementation. The opt-in `tests/browser/voice-import.spec.ts` checks live discovery and real ONNX output for a newly copied folder; see its command in [VOICE_PACKAGES.md](VOICE_PACKAGES.md).

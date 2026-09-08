# Speech delivery evaluation — 8 September 2026

This is a local engineering check of the previous Kural browser pipeline against the updated pipeline, using the same pinned KittenTTS Nano model. It is not a comparison against the upstream Python runtime or a human naturalness score.

## What was verified

- 14 unit tests passed, including real eSpeak phonemization with restored punctuation, contractions and quoted questions, paragraph boundaries, preservation of quiet endings, ordered pauses, and WAV validity.
- The browser integration test passed with real model loading, playback, cancellation, replay, clipboard, themes, and mobile layout.
- After Ready, all networking was disabled. Fresh synthesis and 48 kHz WAV export still succeeded. The captured request list contained zero POST requests. Initial model downloads used Hugging Face/CDN, and application/runtime files came from the local site.
- TypeScript and lint checks passed.

## Timing observations

Bella voice, speed 1x, 24 kHz, one WASM thread, three repetitions per text and version. First chunk and total synthesis times exclude model loading, Web Audio/device latency, and WAV encoding. Medians are shown.

| Text | Previous first PCM | Updated first PCM | Previous total synthesis | Updated total synthesis |
| --- | ---: | ---: | ---: | ---: |
| Station story | 10.12 s | 7.40 s | 29.83 s | 23.50 s |
| Quoted dialogue and paragraph | 7.15 s | 4.56 s | 22.10 s | 20.89 s |

The updated run had lower first-chunk medians on these two texts, but this small run does not establish a general or causal speed improvement. Versions were measured in separate groups with one resident model to limit memory use, so order and system-load effects remain. The host was an Intel Core i5-1335U with about 16 GB RAM; a sample during measurement showed only 988 MB free and 49% CPU load. Do not present these as clean maximum-throughput benchmarks.

The estimated playback queue still ran dry under this load: the updated maximum accumulated gap across trials was about 0.81 s for the story and 12.16 s for the dialogue. This estimate uses phrase ready times and durations, not a recorded speaker-output measurement. **Continuous, instant speech is not established on this device under these conditions.**

The update also changed generated durations: story median 20.82 → 22.86 s, dialogue 16.95 → 20.29 s. Restored punctuation changes model output and the pause layer adds spacing. Longer audio can lower real-time factor without reducing computation; use the actual synthesis times rather than RTF as evidence here.

## Reproduce and listen

Raw data: [speech-evaluation-2026-09-08.json](speech-evaluation-2026-09-08.json).

The local run saved `test-results/performance/story-before.wav`, `story-after.wav`, `dialogue-before.wav`, and `dialogue-after.wav`. These generated listening artifacts are ignored by Git; `scripts/measure-browser.mjs` regenerates the updated samples. The exact previous worker bundle is retained outside the Site checkout at `../.cache/kural-before.worker.js` for reproducing this pair.

Previous source: `294ecd2647ed4a472d6c39192d94c01a41c5c264`.

Worker SHA-256 before: `6281f396d543d7da84690b8df607b145e4ea19cd0221ca4f54c37530a838fb53`.

Worker SHA-256 after: `c948b349079d9ba44a3603a5a9089ecfe36eb93e5e6cecc7d3d92bb3acb33de6`.

No listener preference study or MOS test was conducted. The implementation restores missing model cues and improves pause handling; human realism still needs blinded listening evaluation across more voices and texts. See [the full pipeline explanation](VOICE_PIPELINE.md) for limits and next steps.

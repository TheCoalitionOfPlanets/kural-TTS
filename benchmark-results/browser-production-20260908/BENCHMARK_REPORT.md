# Voice Lab browser validation — 8 September 2026

The production build successfully loaded the actual KittenTTS Nano 0.8 model and generated both comparison outputs in Chromium. This is an exploratory browser comparison, not a reproduction of the native Python benchmark.

| Median of 3 trials | Original browser strategy | Enhanced pipeline |
| --- | ---: | ---: |
| First PCM audio available | 3,610.6 ms | 1,651.2 ms |
| Total generation | 5,387.4 ms | 5,334.4 ms |
| Audio duration | 13.95 s | 14.19 s |
| Real-time factor | 0.3862 | 0.3759 |
| Phrases per trial | 3 | 4 |
| Estimated delivery gaps | 0 ms | 0 ms |

Enhanced first audio arrived **54.3% sooner** in this prompt's median result. Total generation was approximately unchanged (1.0% lower). These results do not establish a general advantage across texts or devices. The third trial was substantially slower for both pipelines, showing timing variation during the run. Inspect the raw trials rather than treating three samples as a statistical study.

## Configuration and measurement

- Same Nano 0.8 weights and voice archive for both pipelines, pinned revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`.
- Jasper, public speed 1.0 with model voice speed prior, one WebAssembly CPU thread, warmed shared session.
- Three trials per pipeline, randomized pipeline order within each pair. Live playback disabled during timing.
- Production build served locally through the Cloudflare preview runtime; automated Chromium browser. Cold model load and warmup took 21.96 seconds, excluded from inference timing.
- First-audio timing ends when PCM is ready in the worker. It does not measure physical speaker onset. Total timing excludes final WAV encoding.
- Baseline is a JavaScript adaptation of the original sentence strategy and uses a different phonemizer/runtime from Python. Do not compare this table directly to the native results from `benchmark-kitten.py`.

Text: “When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?”

## Validation

- Seven regression checks passed for normalization, preserved content, phrase planning, invalid input, medians, and float WAV encoding.
- TypeScript, lint, and production build passed. npm audit reported zero known vulnerabilities after dependency updates.
- Browser test passed real model download, inference, randomized repeated comparisons, valid finite metrics, JSON export, both complete audio playbacks, blind-vote controls, narrow-screen layout, cached reload, empty-input validation, cancellation, and engine recovery.
- A separate production smoke test enabled live playback and generated a date-and-time prompt: two actual 24 kHz audio chunks were scheduled through Web Audio (7.3 seconds total), with no interface errors.
- The test's automated vote only exercises the interface. It is **not** evidence of human preference or improved naturalness. The exported benchmark was saved before that vote.

Source commit: `1ff01c9f7e4b72f4aba9422c6a345d2a1c9a206b` in the `voice-lab` checkout.

Raw data: [browser-benchmark.json](browser-benchmark.json). Visual checks: [desktop-results.png](desktop-results.png), [mobile-results.png](mobile-results.png).

The enhanced pipeline implements shorter initial phrases, content-preserving normalization, and conservative tail trimming. It is not a retrained or newly humanized model. Use the interface's blind listening test with real listeners before drawing quality conclusions.

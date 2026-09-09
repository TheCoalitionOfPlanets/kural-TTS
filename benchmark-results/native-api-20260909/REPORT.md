# Native CPU API evaluation — 9 September 2026

The persistent native service and frontend integration are implemented. **The two-second release gate failed.** At the time of measurement, no commit, GitHub push, Vercel deployment or paid inference host had been created for this candidate. The repository owner subsequently authorized publishing the source and results in five commits. Publication does not qualify the candidate for deployment. Earlier successful local subprocess measurements remain historical evidence; they do not override the HTTP failures below.

The JSON assessments and source manifests are snapshots of the uncommitted measurement state. Their recorded publication flags and base revision remain unchanged to preserve that provenance.

Vercel is linked to the repository's `main` branch. Source publication therefore includes a `git.deploymentEnabled.main: false` guard in `voice-lab/vercel.json`, preventing automatic deployment of this failed candidate. The guard must be reconsidered after release validation passes; no explicit CLI deployment was requested for source publication.

## What was built

The request path is browser worker → same-origin Next.js `/api/tts` proxy → persistent Node HTTP service → resident Python ONNX Runtime CPU session → complete float32 PCM → browser decoding. The proxy is compatible with the existing Vercel build; the resident service runs separately. Setting `KURAL_NATIVE_URL` selects it. Without that configuration the application retains browser WASM inference.

The native service loads and verifies the pinned model/archive once, warms all eight voices before readiness, and reuses the session. It uses four intra-op threads, sequential graph execution and disabled thread-pool spinning by default. These are measured candidate settings, not universal optimum settings. The unchanged FP32 weights, voice embeddings, token preparation, speed adjustments and punctuation/fade shaping are shared with the browser pipeline. No WebGPU was added.

The service permits one active synthesis and three pending requests. Pending requests expire after two seconds; HTTP 503 responses count as failures. Cancellation drops queued work; an active ONNX call retains its slot until it returns, then stale output and remaining phrases are discarded. Binary float32 transport retains sample values. Optional PCM16 transport is available but was not used for the all-voice browser measurements.

Request validation, body/audio limits, private bearer credentials, readiness checks and stage timing are implemented. Server mode is labelled in the interface and offers an explicit on-device fallback. It sends the entered text to the configured service. It currently returns the complete waveform rather than intermediate phrases, so first audio and total generation time are approximately equal.

## Measurement contract

Every voice uses this exact 17-word sentence:

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.

Public speed is 1x; model output is 24 kHz. The model is `KittenML/kitten-tts-nano-0.8`, revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Its SHA-256 is `320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e`; the voice archive SHA-256 is `8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f`.

All-voice measurements use a production Next.js server at localhost:4319 and the native service at localhost:4320. The browser benchmark sends real synthesis requests directly through the native worker and proxy, bypassing replay caching. Each voice receives an excluded warmup, followed by five shuffled measured repetitions with seed 20260909.

Total time starts at the page's generation `postMessage` and ends when the complete PCM reaches the page. It includes preparation, inference, shaping, subprocess transport, HTTP/proxy transport and worker decoding. Model startup, warmups, Auto-play debounce, playback/device delay, WAV export and the benchmark's post-timing audio analysis are excluded. Localhost measurements do not include an actual user-to-host internet path. The under-two-second check is strict for every measured request; a median alone does not pass it.

## First complete API run: failed

The first run started at 08:37:23 UTC and finished at 08:39:09 UTC. All 40 requests completed, but only **29/40** finished under two seconds. All eight voices had at least one failure of the latency threshold.

| Voice | Median total | Maximum total | Under 2 s |
| --- | ---: | ---: | ---: |
| Bella | 1.613 s | 12.055 s | 3/5 |
| Jasper | 1.258 s | 2.730 s | 4/5 |
| Luna | 1.197 s | 8.496 s | 3/5 |
| Bruno | 1.169 s | 4.553 s | 4/5 |
| Rosie | 1.371 s | 7.966 s | 3/5 |
| Hugo | 1.035 s | 2.777 s | 4/5 |
| Kiki | 1.092 s | 3.122 s | 4/5 |
| Leo | 1.325 s | 4.195 s | 4/5 |

The worst captured request was Bella, round five: **12,054.91 ms total**, including **11,732.89 ms inference**, 159.28 ms phonemization, 31.10 ms subprocess overhead and 0.106 ms queue wait. Inference accounted for about 97.3% of this request. This identifies the dominant timed stage; it does not establish why native execution slowed. Shared CPU conditions, clock changes and runtime behavior have not been isolated as causes.

The initial concurrent-load screen attempted 48 requests: 18 completed, all above two seconds, and 30 returned HTTP 503. At concurrency two, 12 of 24 completed; at concurrency four, 6 of 24 completed. Three repetitions per voice/configuration constitute a screen, below the full five-repetition gate minimum.

### Evidence retention incident

Playwright's previous default output directory was `test-results`. A browser test cleared that directory, deleting the first API benchmark's raw trial JSON and the initial load-screen/control files. Their captured console summaries are retained in [console-recovered-summary.json](console-recovered-summary.json), explicitly labelled as recovered summaries rather than original raw trials. Exact missing trial files have not been reconstructed or claimed available.

Playwright now clears only `test-results/browser`; benchmark defaults and reproduction commands use `outputs/benchmarks`. The follow-up run below retains fresh raw JSON separately. It does not replace or erase the first run's failures.

## Durable repeat verification: failed

Started 2026-09-09T09:09:05.628Z; finished 2026-09-09T09:12:10.667Z. All **40/40** requests completed and produced valid audio. Only **3/40** were below two seconds. Every voice failed the strict all-requests threshold. Raw trials, memory samples, configuration and stage measurements are preserved in [all-voices-rerun.json](all-voices-rerun.json).

| Voice | Median total | Maximum total | Median inference | Under 2 s |
| --- | ---: | ---: | ---: | ---: |
| Bella | 4.617 s | 5.023 s | 4.468 s | 0/5 |
| Jasper | 3.791 s | 8.381 s | 3.664 s | 0/5 |
| Luna | 3.560 s | 4.515 s | 3.404 s | 0/5 |
| Bruno | 3.787 s | 4.435 s | 3.654 s | 0/5 |
| Rosie | 3.609 s | 4.718 s | 3.447 s | 0/5 |
| Hugo | 2.684 s | 3.619 s | 2.471 s | 2/5 |
| Kiki | 3.927 s | 5.297 s | 3.790 s | 1/5 |
| Leo | 4.412 s | 5.723 s | 4.265 s | 0/5 |

The repeat run used 13th Gen Intel(R) Core(TM) i5-1335U, 12 logical processors, win32 10.0.26200, Node v24.19.0 and Chromium 153.0.8010.12. The service's measured startup/warmup was 52.204 seconds, excluded from request timings. Service startup overlapped functional setup; it is not an isolated cold-start benchmark.

The worst repeat request was Jasper, round 3: 8.381 s total, 8.100 s inference, 0.057 ms queue wait. Full per-stage timings remain in the raw file. Repetition was sequential; no functional test or build ran alongside the measured performance loop. This does not control unrelated host activity or establish a cause for timing variation.

Across all 40 repeat requests, total measured time was 153,540.07 ms and native inference accounted for 147,083.36 ms, about **95.8%**. This limits what proxy, encoding and decoding improvements alone could save on these measurements.

The original first-run summary is preserved above. Both runs failed independently. A different host or runtime configuration requires new measurements; neither median improvements nor the earlier subprocess-only success qualify this candidate for release.

## Durable concurrent-load screen: failed

The repeat screen used the same warmed service, original sentence and float32 response, with three repetitions per voice at each concurrency. Total time includes full HTTP body receipt, PCM decoding and audio validation. It is a Node HTTP client measurement through the frontend proxy, not a browser playback test.

| Simultaneous requests | Attempted | Completed | HTTP 503 | Under 2 s | Maximum successful total |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2 | 24 | 14 | 10 | 1 | 6.116 s |
| 4 | 24 | 7 | 17 | 1 | 5.108 s |

Across 48 attempts, 21 completed, 27 returned HTTP 503 and only 2 were under two seconds. Both successful slow responses and rejected requests fail the target. Three repetitions are a screen, below the full gate minimum of five. The observed failures already disqualify this setup; the shorter screen is not a passing production acceptance run. See [concurrency-rerun.json](concurrency-rerun.json) for every request and response status.

The one-worker queue prevents overlapping native calls but cannot provide enough immediate capacity at this measured service time. One successfully completed request must release the slot before the next can start. Replicas would require measured CPU capacity and load balancing; no replica or hosting configuration was deployed.

## Functional validation

- Shared-input parity passed all 120 tensor comparisons across 40 cases and all 14 shaping cases, including equality with the prior golden reference. See [input-and-shaping-parity.json](input-and-shaping-parity.json).
- The real native UI test passed generation, 48 kHz WAV headers, cached replay, cancellation, pending Auto-play edits, server outage messaging, desktop/mobile layout and absence of browser model/runtime downloads. See [native-ui.json](native-ui.json) and [mobile screenshot](native-mobile.png).
- Explicit fallback loaded the real pinned browser model from local test fixtures, disabled networking, generated fresh Jasper speech and issued no POST requests. See [native-manual-fallback.json](native-manual-fallback.json).
- An initial UI rerun timed out on a five-second startup assertion while the service/frontend were becoming ready. The failure is retained in [native-ui-startup-timeout.json](native-ui-startup-timeout.json). The functional test now verifies service readiness before navigation and allows 30 seconds for UI initialization; the two-second synthesis benchmark is unchanged.

- Default browser mode passed the full UI regression with SHA-256-verified local model fixtures: fresh offline speech, 48 kHz export, replay, Auto-play, clipboard/theme and responsive layout. See [default-browser-ui-fixture.json](default-browser-ui-fixture.json). The separate real-download attempt failed with `net::ERR_NETWORK_ACCESS_DENIED` for both Hugging Face artifacts; [that failure is retained](browser-download-failure.json). Fixture success does not validate live downloads.

- Final unit/API suite: **26 passed, zero failed** ([log](unit-tests.txt)). TypeScript passed after `next typegen`. Lint completed with zero errors and one existing `postcss.config.mjs` anonymous-export warning ([log](lint.txt)). Generated benchmark bundles are excluded from lint.
- Both Next.js/Vercel and vinext/Vite production builds passed earlier in this work session. No subsequent product logic changed; the later CSS edit only normalized line endings. Final test/tooling/docs edits were checked separately.
- The benchmark worker hash matches the current compiled native worker. [source-manifest.json](source-manifest.json) records the implementation source hashes and uncommitted base revision. [assessment.json](assessment.json) records the failed release decision and validation boundaries.

Audio validity and input/shaping parity do not establish human naturalness, intelligibility equivalence or a listening-test score. Those require listening review. A successful build or functional test does not establish acceptable latency.

## What is required before release

1. Select the actual persistent CPU host and region. Run the unchanged model there before adopting a thread count or paying for a larger setup. Keep Vercel as the frontend/proxy, with the resident service behind authenticated HTTPS.
2. Profile native ONNX operators and sustained CPU behavior on that host. The observed inference spikes leave no credible two-second service budget on the tested setup. Transport-only changes cannot remove multi-second inference time.
3. Establish enough measured inference headroom for proxy/network/decoding and queue delay. The earlier 1.893-second local maximum left only 107 ms; that is insufficient evidence for the end-to-end target.
4. Measure all eight voices from the intended client location with one, two and four simultaneous requests. Retain all errors/timeouts, publish median/p95/maximum and success counts, and increase repetitions for the deployment acceptance run. Size isolated workers from those results; simply adding competing workers on the same constrained CPU is not evidence of capacity.
5. Evaluate representative longer passages and listening quality. A two-second complete-waveform target for this sentence does not cover arbitrary input length. The earlier 41-word native test already exceeded two seconds. Any narrower input contract needs explicit agreement; do not silently substitute time-to-first-audio for total latency.
6. Deploy to Vercel and verify the live path only after the agreed latency and quality checks pass. The current failed candidate is not eligible for deployment. Source publication was separately authorized after this evaluation; commits and the authenticated push use Madan94.

Reproduction commands and service configuration are in [the native service guide](../../voice-lab/native/README.md). Historical [browser CPU failures](../cpu-latency-20260909/REPORT.md) and [native subprocess feasibility results](../native-cpu-feasibility-20260909/REPORT.md) remain available separately.

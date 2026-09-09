# Native CPU feasibility - 9 September 2026

## Decision

Proceed to a warm native CPU API prototype and an actual host benchmark. The fixed 17-word sentence completed below 2,000 ms in **all 80 local measured requests**, with ten requests per voice. This establishes local feasibility for this workload. **The live release gate remains unmet:** HTTP, internet transfer, concurrent users and subjective audio quality have not been validated.

The slowest local request was Bella at **1.893 s**, leaving only **107 ms** under the requested total. Native inference alone exceeded the proposed 1,300 ms compute budget in **33/80** requests. A faster or better-tuned host and transport measurements are required before promising a two-second live response.

No WebGPU or server GPU was used. The original FP32 model and all eight voices remain intact. This study added benchmark tooling and documentation; the deployed application still runs browser WASM. At the time of this analysis, no commit, GitHub push, hosting purchase or Vercel deployment had been made. Source publication was authorized later; the subsequent [native API evaluation](../native-api-20260909/REPORT.md) retains the failed deployment gate.

## Exact workload and measurements

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers.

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

*Bella's previous browser median uses four completed requests; its fifth request timed out at 180 seconds. The other browser voices completed five requests each. That failed browser run is preserved in the [browser CPU report](../cpu-latency-20260909/REPORT.md). Browser measurements and native measurements happened at different times and used different thread counts. These are descriptive comparisons on the same laptop, not a controlled runtime-only speedup estimate.*

Each new request performs real inference. The complete shaped waveform is assembled before timing stops. There is no generated-audio cache. The fixed sentence yields one phrase, 106 input IDs and approximately 4.99 to 7.79 seconds of speech depending on voice. Audio playback duration is distinct from generation latency.

Native configuration: **ONNX Runtime 1.29.0, CPUExecutionProvider, eight intra-op threads, one inter-op thread, sequential graph execution, all graph optimizations enabled, spinning enabled**. One resident session, one excluded warmup per voice, then ten shuffled rounds. The random seed was 20260909. All measured requests and warmups are retained in [all-voices.json](all-voices.json).

Hardware: 13th Gen Intel(R) Core(TM) i5-1335U, 12 logical processors, 15.6 GiB RAM, Windows 10.0.26200, Node v24.19.0, Python 3.12.9, NumPy 2.5.3. Power, thermals and background activity were not controlled. Eight software threads on this hybrid laptop do not specify eight identical server cores or predict another machine's performance.

The timed local pipeline includes the existing JS text planner and phonemizer, tensor preparation, input hashing, JSON/base64 stdio transport into a persistent Python process, native inference, PCM decoding, the existing audio-shaping function, two event-loop yields per phrase, and complete PCM assembly. Native inference is also timed separately. The recorded `rpcMs` already includes `inferenceMs`; they must not be added together.

Excluded: model download, Python process startup, session creation, warmups, HTTP/TLS/network transfer, WAV or codec encoding, playback/device latency, and final post-timing validity checks. Session creation for the eight-voice run took 624 ms; that is only session creation, not total cold startup. All trial outputs passed finite-sample, nonempty and non-silent checks. These checks do not establish intelligibility or naturalness.

## Why this comparison is valid for the Kural inputs

The helper extracts the application's current input-preparation statements using the TypeScript AST. It directly reuses its voice archive reader, text planner, phonemizer and audio shaping. The native Python host receives the resulting tensors; it does not substitute upstream Python tokenization or upstream trimming rules.

- Pinned revision: `7a1db645b1f3ab9420761d87428e042b9cec3f26` of `KittenML/kitten-tts-nano-0.8`.
- FP32 model SHA-256: `320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e`.
- Voice archive SHA-256: `8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f`.
- Public speed 1x; the existing per-voice model speed adjustments and style-row lookup are preserved.
- Browser/Node parity passed **40 phrase/voice cases and 120 tensor comparisons** over the fixed sentence and two additional texts containing questions, contractions, times and currency. Token IDs, phonemes, boundaries, tensor types, dimensions and tensor byte hashes all matched.
- **14 synthetic PCM cases** matched byte for byte between browser and Node, covering all seven boundary types and final/non-final phrases.
- Every native inference separately checks the input tensor SHA-256 values in Python against those calculated in Node.

See [input-and-shaping-parity.json](input-and-shaping-parity.json) for the exact cases and source hashes. Parity covers these inputs and the shared preprocessing/postprocessing code. The native model waveform was not tested for bitwise equality against WASM; randomized model operations and differing numerical kernels mean that cannot be inferred from matching inputs. No naturalness score or quality equivalence is claimed.

## CPU thread screening

| Screen | Threads | Bella median | Bella maximum | Jasper median | Jasper maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1, 2, 4 | 1 | 4.324 s | 4.883 s | 3.485 s | 3.858 s |
| 1, 2, 4 | 2 | 2.923 s | 3.054 s | 2.195 s | 2.430 s |
| 1, 2, 4 | 4 | 1.840 s | 1.952 s | 1.418 s | 1.525 s |
| 4, 6, 8 | 4 | 1.851 s | 2.046 s | 1.398 s | 1.507 s |
| 4, 6, 8 | 6 | 1.597 s | 1.620 s | 1.217 s | 1.218 s |
| 4, 6, 8 | 8 | 1.500 s | 1.732 s | 1.161 s | 1.168 s |

Each screen has three measured runs per voice/configuration. Configuration order was shuffled by round; a fresh session and voice warmups preceded each configuration block. These small screens selected eight threads for the independent 80-request run. Four threads crossed two seconds in the later screen, and increasing thread count cannot be assumed to help on another CPU. See [screen-1-2-4.json](screen-1-2-4.json), [screen-4-6-8.json](screen-4-6-8.json), and [ONNX Runtime's thread configuration guidance](https://onnxruntime.ai/docs/performance/tune-performance/threading.html).

## Length limit check

An additional 41-word passage was measured with the same eight-thread setup, three requests each for Bella and Jasper:

> The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers. Beyond the gate, children were walking to school while their parents exchanged greetings. It was an ordinary morning, but everything seemed a little brighter.

| Voice | Complete local median | Complete local maximum | Phrase count |
| --- | ---: | ---: | ---: |
| Bella | 4.623 s | 4.724 s | 3 |
| Jasper | 3.406 s | 3.420 s | 3 |

All six requests exceeded two seconds. See [long-passage.json](long-passage.json). The 17-word result therefore cannot support an unrestricted text-length promise. Streaming can expose earlier phrases, but it does not satisfy a complete-audio deadline for this longer passage.

## Next implementation steps and acceptance criteria

1. **Build a local native API adapter with the existing JS pipeline.** Extract the shared preparation/shaping functions into an explicit reusable module when implementing the service; AST extraction is currently a comparison tool. Keep one native ONNX session loaded per worker, warm it before readiness, and retain the pinned model, voice mapping, pauses and fades. Separate cold startup from warmed requests in telemetry. This architecture moves synthesis into a service; the Vercel frontend would call that service.
2. **Benchmark the intended host before choosing its size.** Test its native kernel timing on all eight voices and representative normalized lengths. Target <=1,300 ms inference, <=500 ms for preparation, queueing, transport and response handling combined, and 200 ms margin. These are proposed budgets, not achieved results. Current local measurements miss the inference budget in 33 requests. Profile native operators, then test actual CPU allocation/thread counts and spinning settings. If the available CPU cannot meet the compute budget, evaluate stronger CPU hardware or a separately benchmarked server GPU; either path can keep WebGPU disabled.
3. **Use a persistent inference service while retaining the Vercel UI.** Vercel documents 1 vCPU for standard Functions and a 2-vCPU performance option on eligible plans. Merely uploading this eight-thread benchmark to a function does not reproduce the laptop allocation. The account's current plan was not checked or changed. See [Vercel Function CPU allocations](https://vercel.com/docs/functions/configuring-functions/memory). Select hosting only after performance and cost are known; no paid resources have been provisioned.
4. **Benchmark the complete response path.** Use a binary audio response and persistent connections. For Bella's typical 7.79-second output, 24 kHz mono float32 occupies about 748 KB; 16-bit PCM occupies about 374 KB. At an illustrative 10 Mbit/s, the PCM16 payload alone takes about 299 ms, before request/response latency and encoding. That exceeds the worst local run's remaining 107 ms. Evaluate PCM16 and, if needed, compressed audio with measured encoding/decoding cost and listening checks. Any codec change must retain acceptable speech quality. Measure from the actual frontend request through receipt and decoding of the entire audio response.
5. **Validate queueing and quality before release.** Start with one in-flight synthesis per worker and bounded queues; test 1, 2 and 4 simultaneous requests to size replicas and prevent CPU oversubscription. A waiting request can consume the two-second budget even if inference is fast. Report queue time, errors, timeouts, per-voice median/p95/max, and cold starts separately. Run at least 100 requests per voice on the fixed sentence, plus varied text, on the intended network/device. Keep every failed or slow request. Compare generated speech for pronunciation, missing endings and pause continuity. Define any supported normalized-text/token limit from measurements.
6. **Deploy only after the real release gate passes.** All eight voices must return complete audio within two seconds across the agreed test matrix, with the supported workload and concurrency stated. A finite benchmark is evidence for that matrix, not a universal latency guarantee. Source and benchmark publication was separately authorized after this study, using Madan94 as author, committer and authenticated GitHub identity. Deployment and claims of live sub-two-second performance remain gated on the actual measurements.

The browser fallback can remain available, with its separately measured latency. A fallback, shorter benchmark, replay cache, faster playback speed or first-audio metric must not be counted as a pass for the complete-audio requirement.

## Tooling validation

Browser/Node parity checks passed, all four native benchmark runs completed, and all five saved raw artifacts were verified byte for byte against their original outputs. The 80-request assessment and current application source hashes were independently checked. JavaScript syntax checks and Python compilation passed. ESLint passed with zero errors and one existing warning in `postcss.config.mjs`; generated benchmark bundles are excluded from linting through `test-results/**`. No application synthesis behavior was changed in this analysis.

## Reproduction

Run from `voice-lab` with its installed lockfile dependencies. The recorded native environment used Python 3.12.9 with `onnxruntime==1.29.0` and `numpy==2.5.3`. The scripts default to the existing local cached Python/model paths; on another machine pass `--python C:/path/to/python.exe --model C:/path/to/kitten_tts_nano_v0_8.onnx --archive C:/path/to/voices.npz`. Match the hashes above. No downloads are performed by these scripts.

```powershell
node scripts/verify-native-parity.mjs --output test-results/native-parity
node scripts/benchmark-native.mjs --threads 1,2,4 --voices Bella,Jasper --repeats 3 --output test-results/native-screen
node scripts/benchmark-native.mjs --threads 4,6,8 --voices Bella,Jasper --repeats 3 --output test-results/native-screen-high
node scripts/benchmark-native.mjs --threads 8 --voices Bella,Jasper,Luna,Bruno,Rosie,Hugo,Kiki,Leo --repeats 10 --output test-results/native-all-voices
node scripts/benchmark-native.mjs --threads 8 --voices Bella,Jasper --repeats 3 --sentence 'The morning sun warmed the quiet garden, and a gentle breeze carried the scent of fresh flowers. Beyond the gate, children were walking to school while their parents exchanged greetings. It was an ordinary morning, but everything seemed a little brighter.' --output test-results/native-long-passage
```

Run CPU benchmarks sequentially. The benchmark's exit status records successful execution; it does not certify live latency. Source and model hashes, tensor fingerprints, stage timings, warmups, session creation times and all measured requests are retained in the JSON artifacts. Generated bundles and representative float32 audio remain in the ignored `voice-lab/test-results` directory. The browser parity check used local Playwright Chromium 153.0.8010.12 because no connected in-app browser was available.

# Persistent native CPU speech service

This optional service runs the pinned KittenTTS Nano FP32 model in one persistent Python ONNX Runtime process. The Vercel frontend proxies requests to it through `/api/tts`. Text preparation, voice embeddings and audio shaping come from the same shared modules as the browser worker.

The implementation is a local candidate. The two-second production latency requirement must be checked against the latest API report and the intended host; the earlier local feasibility numbers are not a live-service guarantee.

## Run locally

From `voice-lab`, with the existing local cached model and Python environment:

```powershell
npm.cmd run native
```

The service listens on `http://127.0.0.1:4320` after loading the model and warming all eight voices. Defaults are four native intra-op threads, sequential graph execution and spinning disabled. Thread count is configurable and must be measured on the intended CPU.

In a second terminal, configure the frontend server and start the tested Next.js production build:

```powershell
$env:KURAL_NATIVE_URL='http://127.0.0.1:4320'
npm.cmd run build:vercel
node node_modules/next/dist/bin/next start -p 4319
```

Open `http://localhost:4319`. The page explains that server speech requires internet access. Its **Use on-device speech** button explicitly switches back to the browser engine. A failed server request does not silently switch runtimes. Without `KURAL_NATIVE_URL`, the frontend uses the browser engine normally.

On a fresh checkout, use Node 24 and Python 3.12 with the packages in `native/requirements.txt`. Download the pinned model and archive separately, then pass their paths and the Python executable explicitly:

```powershell
node scripts/start-native.mjs --python C:/path/to/python.exe --model C:/models/kitten_tts_nano_v0_8.onnx --archive C:/models/voices.npz --threads 4 --no-spinning
```

The default Python path is a workspace convenience; it is not bundled with the repository. Linux deployments likewise need explicit executable/model paths. The recorded implementation tests were run on Windows; performance on another operating system or host remains unverified.

The service checks these exact artifacts before starting:

| Artifact | SHA-256 |
| --- | --- |
| `kitten_tts_nano_v0_8.onnx` | `320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e` |
| `voices.npz` | `8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f` |

Both come from `KittenML/kitten-tts-nano-0.8`, revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. The service performs no model downloads and never accepts an arbitrary model path from an HTTP request.

## Request path

1. The frontend reads `GET /api/tts` to select browser or server speech.
2. Server mode uses the small native worker; it downloads no ONNX browser runtime or model weights.
3. `POST /api/tts` validates the request, adds the private backend credential and streams the native response. The backend address and token stay on the server.
4. The native service plans phrases, phonemizes them, constructs the exact tensors, runs the resident CPU session and applies the existing pauses and fades.
5. The complete waveform returns as binary float32 PCM. The worker validates/decodes it before reporting completion. The page handles playback and WAV export at the selected sample rate.

Each server request returns a complete waveform. Live Streaming makes an immediate one-word request followed by bounded phrase requests, and schedules their audio in one ordered playback session. It does not wait for the complete paragraph. Ordinary server-mode Play still returns a complete waveform. Its first audio arrives after complete synthesis; it does not stream intermediate model frames. Long passages therefore take longer, even though the existing phrase pauses are preserved. Browser mode retains its existing phrase streaming behavior.

`POST /v1/speech` accepts JSON with `text`, one of the eight `voice` names, `speed` from 0.5 to 2, and optional `format` (`f32`, the default, or `pcm16`). The optional boolean `continuation` retains continuing prosody when the input is an unfinished phrase; ordinary requests default to `false`. The browser worker uses `f32`, preserving sample values on the wire. The optional PCM16 encoding halves the payload and introduces integer quantization; it is available for separate transport/quality evaluation.

Input is limited to 1,500 characters, 32 planned phrases and 16 KiB of JSON. Each phrase retains the original 510-token limit. Responses include sample format, sample count, 24 kHz sample rate, phrase count and `Server-Timing` measurements. Every successful output is checked for nonempty, finite and non-silent audio.

## Queueing, cancellation and readiness

Each service process permits one active synthesis and at most three pending requests. Pending requests expire after two seconds by default and return HTTP 503. **Rejected requests count as failed requests in benchmarks.** Queue time is included in successful response timings. These limits protect the process; they do not establish a two-second response guarantee.

Cancelling a client request removes queued work. An active native ONNX call finishes before releasing its CPU slot; remaining phrases and stale output are discarded. This avoids overlapping calls or destroying the warm session. A process failure or a native call exceeding 30 seconds marks the service unavailable; restart the service to recover. There is no hidden restart/retry loop in the timed request path.

`GET /health` reports readiness, runtime configuration and aggregate queue/request counters, without recording submitted speech text. Startup includes model hash checks, session creation and voice warmups. These costs are separate from warmed request timings. An always-on host must retain at least one ready service instance if cold starts are outside the supported latency contract.

## Hosting configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `KURAL_NATIVE_URL` | Frontend/Vercel server | Fixed backend origin; omit for browser mode |
| `KURAL_NATIVE_TOKEN` | Both frontend and native service | Matching private bearer credential |
| `KURAL_PYTHON` | Native service | Absolute Python executable path |
| `KURAL_MODEL` | Native service | Absolute pinned ONNX path |
| `KURAL_VOICES` | Native service | Absolute voice archive path |
| `KURAL_THREADS` | Native service | Intra-op thread count |
| `PORT` | Native service | Listener port; default 4320 |

A non-loopback listener requires a token of at least 32 characters. A non-local backend URL must use HTTPS, and the frontend likewise requires a token. Configure secrets through the hosting provider; never use `NEXT_PUBLIC_` for them. Put the native HTTP listener behind the host's TLS ingress. Do not expose the Python subprocess protocol.

CLI options include `--host`, `--port`, `--threads`, `--spinning`/`--no-spinning`, `--max-pending` and `--max-queue-ms`. Each additional process has its own model/session and CPU demand. Size replicas from measured concurrent load; do not assume that several busy requests can share the same CPU budget without increasing latency.

The current implementation does not provision a host or configure paid resources. Vercel continues to host the frontend; the native process requires a suitable persistent compute host. Actual hosting and production release remain conditional on the measured latency and quality gates.

## Validation and benchmarks

```powershell
npm.cmd test
node scripts/verify-native-parity.mjs --golden ../benchmark-results/native-cpu-feasibility-20260909/input-and-shaping-parity.json --output outputs/benchmarks/native-api-parity
node scripts/benchmark-voices.mjs --url http://localhost:4319 --backend native --threads 4 --repeats 5 --profile --audio --enforce-gate --output outputs/benchmarks/native-api-all-voices
node scripts/benchmark-native-http.mjs --url http://localhost:4319/api/tts --concurrency 2,4 --repeats 5 --enforce-gate --output outputs/benchmarks/native-api-concurrency
$env:TEST_BASE_URL='http://localhost:4319'
$env:TEST_NATIVE='1'
node node_modules/@playwright/test/cli.js test tests/browser/native.spec.ts
```

Run performance tests sequentially, after builds and functional checks finish. The browser benchmark includes the native worker, frontend proxy, HTTP transport, inference, shaping, full response receipt and PCM decoding. A localhost result still excludes real internet conditions. The concurrency script retains all failed/overloaded requests and requires at least five repetitions per voice/configuration for its full gate; three-repeat runs are screening only.

Audio validity and tensor parity do not substitute for listening checks or prove naturalness equivalence. No WebGPU, model quantization or voice-speed changes are introduced by server mode.

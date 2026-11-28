# Madhan browser inference optimization

> **For agentic workers:** Use superpowers:executing-plans and test-driven-development. The user directed continued implementation in the current session.

**Goal:** Target 30–40 seconds and at most 60 seconds for fixed short and approximately 60-word inputs, preferring CPU and evaluating WebGPU separately, while preserving the cloned voice.

**Clarified product requirement:** A visitor opens the website and generates speech entirely on their own computer, without installing a runtime or connecting to CDC. CPU/browser execution is the compatibility baseline; WebGPU is optional acceleration. The RTX 4080 result below does not satisfy this broad-device requirement. The current candidate fails the laptop CPU and Intel WebGPU latency checks. A fixed time guarantee requires a bounded input and supported device class; arbitrary hardware, arbitrary text length, and first-download network time cannot have a universal 60-second guarantee. Keep the existing 60-word fixture for comparison until the input contract changes. Native OpenVINO services are outside this requirement.

**Architecture:** Begin with the verified FP32 export and all 22 transformer blocks, 32 Euler steps, CFG 2.0, reference conditioning and native output handling. Move text computation into a once-per-phrase encoder. Evaluate timestep-only layers offline for those same 32 fixed timesteps, replacing their weight storage with FP32 lookup tables. Bind actual per-phrase dimensions to enable runtime shape folding, keeping one specialized session and counting its compilation in request time. Compare every stage with its original. Preserve the current application model until a candidate has appropriate numerical, content and listening evidence.

**Tech stack:** Existing Python 3.11 environment, ONNX 1.23.2, ONNX Runtime 1.32.0, installed ONNX Runtime Web, Playwright and the authenticated CDC SSH connection.

## Constraints and acceptance

- Original checkpoint SHA-256: `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`.
- Preserve all source files and failed experimental evidence. Write candidates to new directories.
- No shortened reference, reduced denoising steps, waveform effects or arbitrary layer deletion.
- Prior native FP16, INT8 and QAT candidates were rejected in listening. Do not select them because automatic checks passed.
- Compare identical texts, speed, conditioning and deterministic initial noise. Record device, provider, threads, startup separately, raw timings, errors and output metrics.
- A benchmark passing the time limit does not prove unchanged speaker identity. Retain raw samples for listening.
- No automatic upload, production deployment or replacement of the pinned model.

## Task 1: Extract invariant computations

- [x] Add small real ONNX fixtures for dynamic shapes, shared weights, per-timestep tables and source immutability.
- [x] Verify failing tests before implementing extraction and specialization.
- [x] Add `voice-lab/scripts/optimize-madhan.py`: pinned FP32 manifest and artifact verification, invariant partition, fixed-schedule tables, valid ONNX graphs and parity checks.
- [x] Verify parity at multiple sequence lengths and timesteps with actual original weights; retain errors and sizes.

## Task 2: Measure actual browser inference

- [x] Reuse existing static server, browser launch settings and Madhan preparation/ISTFT code in a focused candidate benchmark.
- [x] Record original and cached graph results using matched noise. Test CPU and WebGPU independently; retain runtime failures.
- [x] Only retain additional GPU residency or graph changes when comparison demonstrates benefit and numerical agreement.
- [x] Add opt-in optimized-format support to the real worker, preserving the existing pinned revision and legacy format.
- [x] Verify shape binding and conflicting-dimension rejection; preserve a valid previous session if compilation fails.
- [x] Repeat actual application-worker control and finalist runs using the same continuous request noise stream. Finalist completed three repeats per case; control completed two long trials and failed its third GPU readback. Preserve that failure.

## Task 3: Verify and report

- [x] Run Python tests, Node tests and checks appropriate to any changed application files.
- [x] Record measured latency, first audio, asset sizes, numerical and audio validity evidence, and whether the 60-second target passed.
- [x] Write a report with matched samples and explicit limits. Do not claim lossless quality or universal CPU timing without evidence.

## Outcome

The user accepted the matched listening clips. The final actual-worker candidate completed the 60-word request in 49.24–50.30 seconds on CDC RTX 4080 WebGPU, including compilation and range retries. Asset bytes fell from 1,423,750,040 FP32 to 891,478,107 FP32. The preferred 40-second target, CPU ceiling, and laptop Intel WebGPU ceiling remain unmet. Initialization adds about 20.7 seconds and was measured separately. This is a local experimental candidate; no public revision or deployment changed. Full evidence and limitations: `benchmark-results/madhan-speed-20261119/REPORT.md`.

## Review focus

Fixed graph dependencies must never cache sample-dependent values. Initializers shared by the two graphs must remain valid. Unknown or changed source files must fail verification. Cancellation and error paths must release tensors. Browser timings must identify CPU versus WebGPU and exclude neither failed trials nor expensive request stages.

# Madhan browser-local optimization implementation plan

> **For agentic workers:** Use superpowers:executing-plans and test-driven-development. The user repeatedly directed continued implementation and supplied the browser-only requirement; do not reopen design approval questions.

**Goal:** Reduce actual visitor-browser latency while preserving the accepted voice, using the existing short and 60-word fixtures and a 60-second maximum. All inference stays in the browser; no installed runtime or CDC inference service.

**Architecture:** First test the existing model's remaining runtime costs without changing weights, precision, reference or 32-step schedule. Keep latent state, velocity and invariant features on WebGPU and perform Euler updates there, removing per-step readback and upload. Benchmark browser CPU thread settings independently. Retain only demonstrated improvements. If these fail the device target, document the measured gap and compact-model compatibility rather than presenting the RTX result as general compatibility.

**Scope:** Existing worker, benchmark, manifest validation and a focused GPU helper/test. Preserve the original source bundle, approved FP32 candidate, public revision and failed evidence. No upload or deployment. GPU FP32 operation ordering can change samples, so full audio comparison and listening remain separate gates. Browser CPU remains required for any future broad-device release; experimental GPU acceleration does not establish that release gate.

## Task 1: GPU-resident diffusion state

- [x] Write an actual-browser test for repeated GPU Euler updates, non-workgroup-aligned tensor lengths and final readback. Observe it fail before adding the helper.
- [x] Implement owned GPU buffers, ping-pong latent state, reusable velocity output, bounded parameter validation and cleanup.
- [x] Add opt-in experimental benchmark support; preserve the old path and record the enabled policy truthfully.
- [x] Compare fixed-noise audio and timings on the actual laptop Intel GPU. Count failures and compilation. Paired control 42.351 s versus resident 42.101 s does not establish a useful gain. Removed application branches; retain benchmark only.

## Task 2: CPU and compact-model feasibility

- [x] Benchmark existing FP32 fixture with CPU thread settings sequentially, retaining the previous eight-thread failure. One, four and eight threads all exceed 60 s on the short F5 fixture.
- [x] Inspect existing smaller-model browser implementations and local assets before adding a dependency or starting training. Separate upstream claims from local measurements and voice acceptance. Private Pocket18M FP32 prototype: 60 words 4.74–4.82 s on browser CPU, all words pass ASR; listening pending. INT8 has three paragraph word errors and is not selected. No new application dependency installed.
- [x] Record first-load, first-audio and complete generation separately; keep the arbitrary-hardware limitation explicit. Prepared311KB profile reproduces all review PCM exactly without isolation, encoder or original recording.

## Task 3: Verification and handoff

- [x] Run the actual GPU helper check, relevant unit tests, lint/typecheck and application build for retained changes.
- [x] Review the final changes and fix material lifecycle, cancellation, policy and evidence failures. GPU error-scope and readback-cancellation failures reproduced and fixed in actual-browser tests. Custom runtime removed from application after paired timing comparison.
- [x] Update the portable report and work state with measured gains, failures and remaining browser CPU/quality gates. Never claim a universal one-minute deadline.

## Remaining release gate

The user rejected the compact architecture after listening: **“not same at all.”** Preserve the comparison in `benchmark-results/browser-local-20261119/voice-comparison.html` as failed evidence. Its staged model/profile bundle remains in ignored `voice-lab/outputs/madhan/pocket18m-feasibility/fixed-voice-fp32/`, marked rejected. Do not integrate or publish it. The public Madhan-6 pin is unchanged; the browser CPU latency goal is still unmet by an accepted voice. Further compression must target the approved Madhan-6 teacher rather than substitute a different pretrained voice model.

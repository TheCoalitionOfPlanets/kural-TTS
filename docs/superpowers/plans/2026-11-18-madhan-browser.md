# Madhan Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Run the selected Madhan-6 voice inside the visitor's browser using publicly downloadable Hugging Face assets.

**Architecture:** Export the selected F5 transformer and Vocos decoder to ONNX. A dedicated browser worker performs bounded, serial diffusion inference and returns audio through the application's existing worker protocol. Vercel serves code only.

**Tech Stack:** Python/PyTorch export, ONNX Runtime Web, TypeScript, React, existing Node test runner and Playwright.

**Spec:** `docs/superpowers/specs/2026-11-18-madhan-browser-design.md`

## Global Constraints

- Work in the requested repository on `feat/madhan-6-huggingface`.
- Use raw Madhan-6 checkpoint SHA-256 `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`.
- Preserve 32 denoising steps, CFG 2.0, full reference conditioning, and mono 24 kHz output.
- Original checkpoint and recording remain private; converted assets may be public.
- No tokens in browser code, new training, paid inference hosting, or production deployment.
- Preserve existing voices and avoid unrelated UI changes.

## Review Focus

- Absent WebGPU: report an actionable unsupported-device error without changing another voice's runtime.
- Corrupt or incomplete asset downloads: reject before initializing inference and avoid retaining invalid cache entries.
- Long text and low speaking speed: bound diffusion frames before allocating attention tensors.
- Stop during inference: finish the active ONNX call, dispose its tensors, and discard stale output.
- Numerical export errors: compare native and ONNX velocities/decoded audio and run actual browser speech before claiming success.

---

### Task 1: Verified source bundle and browser export

**Files:** Create `voice-lab/scripts/export-madhan.py`, export requirements, and `voice-lab/tests/test_madhan_export.py`. Generated artifacts belong under ignored `voice-lab/outputs/madhan/`.

**Interfaces:** Consume the original `model.json` bundle. Produce `manifest.json`, transformer/decoder ONNX graphs, and precomputed reference conditioning. Manifest records architecture, source SHA, sampler settings, input/output names, asset hashes and sizes. The reference recording and original checkpoint must not enter the public artifact directory.

- [x] Verify all source hashes and uploaded private repository LFS hashes.
- [x] Write and run a failing bundle/manifest validation test that rejects a changed checkpoint and a public artifact list containing original recordings.
- [x] Implement strict source verification and the minimal export script, using pinned F5 source and its exact raw state dictionary.
- [x] Export a single diffusion-step graph and decoder with dynamic bounded sequence length. Precompute reference conditioning with the model's native mel transform and RMS handling.
- [x] Compare several native and ONNX step outputs and decoded audio using identical inputs; record observed errors. Verify dynamic lengths, finite non-silent output, and complete transcripts.
- [x] Run the Python checks and save export evidence before committing this deliverable.

### Task 2: Browser inference and voice integration

**Files:** Create `voice-lab/lib/madhan.ts`, `voice-lab/lib/madhan.worker.ts`, `voice-lab/tests/madhan.test.mjs`, and `voice-lab/tests/browser/madhan.spec.ts`. Modify `voice-lab/app/page.tsx` and `voice-lab/scripts/build-engine.mjs`.

**Interfaces:** Consume Task 1's manifest and artifacts. Produce the existing `loading`, `ready`, `chunk`, `complete`, and `error` worker replies. Keep `GenerateRequest` unchanged.

- [x] Install the existing locked frontend dependencies and run the baseline unit suite.
- [x] Write failing tests for frame bounds at 0.5x speed, text tokenization, sampler schedule, damaged assets, and invalid decoder output.
- [x] Implement the pure input/sampler helpers and verify those tests pass.
- [x] Implement a revision-pinned HF loader with progress, content/hash validation, and bounded cache behavior.
- [x] Implement serial WebGPU inference with cancellation checks between calls, tensor disposal, native RMS inverse scaling, and existing playback/export protocol.
- [x] Add Madhan to the existing selector and worker build, bypassing native-service selection for this voice. Keep Hugo/Jack behavior intact.
- [x] Run actual browser inference for a short and longer phrase, Stop, voice switching, repeat generation, replay, and WAV encoding. Check unsupported-WebGPU behavior separately. The current UI has no download control; preserve its replay behavior without adding unrelated UI.

### Task 3: Publication and application verification

**Files:** Update `voice-lab/README.md`, `voice-lab/THIRD_PARTY.md`, and add `voice-lab/docs/MADHAN.md` with artifact provenance and measured evidence.

**Interfaces:** Publish only Task 1's allowlisted browser assets. Pin Task 2's URLs to the returned public repository revision.

- [x] Review the public artifact list; upload it from this laptop using existing HF access. Verify remote hashes and unauthenticated download access.
- [x] Pin the successful revision in the application and rerun the browser smoke test against hosted files.
- [x] Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build:vercel` from `voice-lab`.
- [x] Document measured download size, browser/provider, startup/generation times, and practical limits. Keep unverified device/voice-quality claims explicit.
- [x] Obtain one fresh whole-branch review, address material findings, rerun affected checks, and leave the branch ready for review without deploying production.

## Execution decision

The user approved proceeding with conversion and integration. Execute inline in the requested branch; use a fresh reviewer after implementation. Keep the plan ledger in ignored `.superpowers/sdd/` so progress survives context compaction.

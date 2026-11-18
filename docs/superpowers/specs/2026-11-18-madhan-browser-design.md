# Madhan-6 browser integration

## Intent

Add Madhan's trained voice to the existing Kural TTS application. Vercel serves the application; Hugging Face stores the large model files; the visitor's browser generates speech. The user selected `madhan-6`, the raw F5TTS_v1_Base checkpoint at 5,000 updates, and requested that files first be copied from CDC to this laptop before uploading.

Work belongs on `feat/madhan-6-huggingface` in `/home/dj/projects/cdc/kural-tts`.

## Approaches

1. **Browser inference with externally hosted assets — requested approach.** Export Madhan-6 and its Vocos decoder to ONNX, then use the application's installed ONNX Runtime Web. This avoids an inference server, but entails a large initial download, substantial client memory, and validation of WebGPU operator support and numerical behavior.
2. **Remote F5 inference — considered, not selected.** Reuse the existing Vercel speech proxy and run PyTorch on CDC or a Hugging Face Space. This avoids browser conversion but requires a reachable inference service and potentially paid hosting. The user clarified that inference should run in the browser.

## Source and storage

The source bundle is `D:/kural-training/voices/madhanraj/models/madhan-6` on CDC. Copy it to the ignored `train/voices/madhanraj/models/madhan-6` directory in the training checkout. Verify every file against `model.json`, including checkpoint SHA-256 `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`.

Upload the original bundle from the laptop to a private `Dijo-404/madhan-6-f5-tts` model repository using existing Hugging Face authentication. Preserve the original checkpoint and genuine reference recording. Do not commit weights, recordings, credentials, or caches to the application repository.

The user approved public downloads of the converted browser artifacts and explicitly requested that originals remain private. Do not place a Hugging Face token in frontend code. This design was approved on 2026-11-18 with permission to proceed with conversion and integration.

## Implementation

Use the existing Hugo/Jack voice selector and worker messaging contract. Add a Madhan worker and its build entry. Keep existing voices and their inference behavior intact. Initialize Madhan only when selected, report download/loading failures, support Stop and stale-job cancellation, and return mono 24 kHz audio for the existing player and WAV-encoded replay. Repository inspection confirmed that the current chat UI has no download control; adding an unrelated control is outside this integration.

Export the selected raw checkpoint, vocabulary, and frozen Vocos decoder using a pinned ONNX export implementation. Preserve the full reference conditioning, the model's own RMS handling, 32 denoising steps, and CFG 2.0. Start with FP32 for a correctness baseline. Adopt FP16 only after comparison demonstrates acceptable output. Do not substitute another speaker's pretrained weights or assume native ONNX success proves browser support.

Pin published assets by Hugging Face revision and record their SHA-256 values. Reuse the existing cache/download pattern where practical. Publish only the conditioning data the browser actually requires; precomputed reference features remain sensitive and still belong to the downloadable voice bundle.

Use WebGPU when verified. Establish WASM feasibility separately; do not silently promise acceptable CPU performance. Devices without a working supported runtime should receive a clear error and retain access to the existing voices. Bound phrase duration and input sizes to avoid unbounded attention memory. Keep generation serial and discard cancelled output.

## Verification and completion

Verify source and uploaded artifact hashes. Compare exported inference with native Madhan-6 using the same conditioning and test inputs. Check finite, non-silent output, sample rate, duration, and transcript accuracy. Test actual inference through ONNX Runtime Web, cancellation, repeat generation, voice switching, and WAV encoding for replay. Record observed load time, download size, runtime, and generation latency without inventing quality or universal device claims.

Run the existing unit tests, TypeScript checks, lint, and Vercel production build. Add focused tests for new loader/runtime logic. Do not deploy production as part of this branch task. Completion requires verified browser speech from the selected checkpoint, hosted assets, and a passing application build; an uploaded PyTorch checkpoint alone is not completion.

## Builder decisions and limits

The builder may choose export tooling, artifact layout, bounded phrase sizes, and numerical comparison tolerances based on measured results. Record consequential decisions and failures. No new training, inference hosting, unrelated UI redesign, or automatic production deployment is included. Speaker identity remains a listening judgment; existing recognizer screens do not establish voice quality.

# Madhan-6 browser voice

Choose **Madhan** in the header voice menu. Hugo remains the initial voice. Madhan downloads its model only when selected, then synthesizes locally through ONNX Runtime Web. The Vercel application neither bundles these weights nor runs F5 inference on a server.

Madhan requires hardware WebGPU with `shader-f16`, a current compatible browser, a roughly **890 MB** initial download, and substantial available memory. Unsupported devices receive an error before the large download; Hugo and Jack remain available. This voice is experimental and can be much slower than the existing voices. There is no automatic CPU fallback for F5.

## Artifacts and privacy

- Public browser model: [Dijo-404/madhan-6-browser](https://huggingface.co/Dijo-404/madhan-6-browser).
- Original private archive: [Dijo-404/madhan-6-f5-tts](https://huggingface.co/Dijo-404/madhan-6-f5-tts), revision `319a586c23a5139a660ea92ce4a76ebfc85e6d04`.
- Local original bundle: `/home/dj/projects/cdc/kural-3000/train/voices/madhanraj/models/madhan-6/`.
- Selected checkpoint SHA-256: `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`.

The original bundle was copied from CDC to the laptop, verified against every `model.json` hash, and uploaded from the laptop. The original checkpoint and genuine recording remain private. The public download contains derived reference mel features and their transcript/vocabulary; these are downloadable speaker conditioning, not a secret or a guarantee against voice reuse. No Hugging Face token is shipped to visitors.

The application pins revision `c8ab800104d4c27297ebe4f2eabe922c3a9dd42c` (Hugging Face branch `optimized-fp32-20261119`) in `lib/madhan-source.mjs`, together with the approved manifest's size and SHA-256. The four browser assets total **891,478,107 bytes**. The previous FP16 bundle stays at `main` revision `3b9ebb205a5a511392b34c1af47b92fa5a350f0f` (741,696,446 bytes) for rollback. The manifest records each graph/conditioning file's size and SHA-256. Downloads, including cached files, are verified before use. Cache quota failures do not prevent inference; storage eviction may require another download.

## Inference

The model is **F5TTS_v1_Base**, raw weights at **5,000 updates**. It is a separate architecture from Hugo and Jack and cannot use their KittenTTS worker or voice embeddings.

1. Download the FP32 diffusion graph, text encoder, Vocos spectral decoder, and derived conditioning.
2. Prepare English character tokens and native reference conditioning. Bound the combined reference/generated sequence to 2,048 mel frames, splitting long phrases at word boundaries.
3. Run 32 Euler denoising steps, sway -1, classifier-free guidance 2.0. Sampling uses browser Gaussian noise; waveforms are not claimed to match PyTorch's seed-42 generator exactly.
4. Restore conditioned reference frames, remove the reference portion, decode spectra, and perform center-mode ISTFT with FFT 1,024 and hop 256.
5. Apply only F5's native reference RMS inverse scaling and return mono 24 kHz audio to the existing player and WAV export.

The worker runs requests serially. Stop invalidates the job; a GPU call already in progress finishes, then remaining steps/output are discarded. GPU device loss reports an error. Silent, non-finite, and out-of-range waveforms are rejected without clipping, trimming, leveling, or effects. Known short-sentence overflow can therefore produce a visible error; try another sentence.

## Export and validation

The exporter uses F5 source commit `600e5fdfbf319f84735557aca80a7aaf60d487e6`, the selected unmodified raw weights, the frozen vocabulary, and Vocos checkpoint SHA-256 `97ec976ad1fd67a33ab2682d29c0ac7df85234fae875aefcc5fb215681a91b2a`.

The FP32 diffusion export matched native transformer outputs at two sequence lengths with maximum absolute errors `0.00002353` and `0.00002218`. Exported spectral decoding plus ISTFT matched native Vocos audio with maximum absolute error `0.0000006822`. FP16 versus FP32 velocity cosine similarity was `0.99999899` and `0.99999726` on the conversion checks. Those checks do not imply identical complete waveforms or perceptual quality.

Single observed browser runs on this laptop's Intel `xe-lpg` hardware WebGPU, using Chrome and **local file delivery**:

| Export | Asset size | Initialization | Synthesis | Output |
| --- | ---: | ---: | ---: | ---: |
| FP32 baseline | 1.42 GB | 8.05 s | 75.77 s | 2.144 s |
| FP16 diffusion, FP32 Vocos | 0.74 GB | 3.98 s | 31.30 s | 2.144 s |

Both runs requested “We finished the project together.” Offline Whisper-small.en matched those words. These are functional content screens and individual timings, not speaker-identity acceptance, a naturalness rating, an internet-download benchmark, or a performance promise for other devices. The final continuation used 838 screened synthetic training clips and 194 held-out synthetic clips. Human listening remains necessary.

The headless test explicitly enabled WebGPU and Vulkan. Default Linux Chrome support and other GPU/browser combinations have not been established by these runs.

The hosted-model production-app test also generated “We finished the project together. Would you like to see how it works?” Offline Whisper matched the complete longer reply. The browser checks exercised Stop with a cancelled request, voice switching, replay, and the actual 24 kHz float WAV blob used for replay. The current chat UI has no separate download button. Unsupported WebGPU, rejected GPU device creation, and an already-lost device all avoid model downloads.

To reproduce the export on Linux, from `voice-lab/`, with the original bundle available locally:

```sh
python3.11 -m venv outputs/madhan-export-env
outputs/madhan-export-env/bin/pip install -r scripts/requirements-madhan-export.txt
git clone https://github.com/SWivid/F5-TTS outputs/F5-TTS
git -C outputs/F5-TTS checkout 600e5fdfbf319f84735557aca80a7aaf60d487e6
PYTHONPATH=outputs/F5-TTS/src outputs/madhan-export-env/bin/python scripts/export-madhan.py \
  --bundle /path/to/private/madhan-6 --output outputs/madhan/fp32
outputs/madhan-export-env/bin/python scripts/export-madhan.py \
  --fp16-from outputs/madhan/fp32 --output outputs/madhan/fp16
python3 -m unittest discover -s tests -p test_madhan_export.py
npm run check
npm run build:vercel
```

To rerun the browser checks, start the built app with `npx next start`, then run `npx playwright test tests/browser/madhan.spec.ts`. Set `KURAL_TEST_MADHAN=1` to include the real hosted-model test, which downloads about 740 MB; otherwise that expensive test is skipped. Use `TEST_BASE_URL` if the app is served at a different address.

The exporter refuses to overwrite an output directory. Its public-artifact allowlist excludes original recordings and checkpoints. FP16 conversion preserves float32 graph inputs/outputs and keeps Vocos FP32. It repairs the converter's internal Cast attributes to match inferred output types, then validates the graph through actual ONNX Runtime inference.

## Experimental FP32 speed candidate — 19 November 2026

The local candidate in `outputs/madhan/fp32-optimized/` moves text computation outside the denoising loop, replaces timestep-only branches with FP32 tables for the existing 32 steps, and specializes actual phrase dimensions. It preserves all 22 transformer blocks, the original reference, CFG, precision and native output handling. The optimizer accepts only the verified original FP32 manifest and checks every artifact before creating a new directory. No dependency was added.

The candidate assets total **891,478,107 bytes**, 37.4% below the **1,423,750,040-byte FP32 reference**. This is larger than the previous FP16 bundle. Optional manifest fields enable the separate encoder, fixed schedule, shape specialization and at most two retries for an out-of-range draw. Legacy manifests keep single-draw behavior; accepted samples are never clipped or normalized.

The actual application worker completed three fixed 60-word requests in **49.24–50.30 seconds on CDC's RTX 4080 WebGPU**, including compilation and two range retries. First audio arrived in about 11.2 seconds. Model initialization was separate (20.7 seconds with local file delivery); cold loading plus generation exceeds one minute. These tests meet the warmed 60-second ceiling for that fixture and device, while the preferred 30–40 seconds remains unmet. WASM CPU with eight threads exceeded 60 seconds on the short fixture. Laptop Intel WebGPU also exceeded 60 seconds on a 12-word sentence. Live chat end-to-end timing and arbitrary text/seed reliability remain unverified.

The user approved the matched listening samples (“it sounds good”). Those samples exactly match the final benchmark audio. This establishes acceptance of those clips, not a universal lossless-quality claim. This bundle is now the pinned hosted revision above. See the [measurement report, reproduction commands and retained failures](../../benchmark-results/madhan-speed-20261119/REPORT.md) and [listening comparison](../../benchmark-results/madhan-speed-20261119/voice-comparison.html).

## Browser CPU experiment — rejected for voice identity

The user rejected this compact model after listening: **“not same at all.”** Neither Pocket FP32 nor INT8 may replace the approved Madhan-6 voice. Keep the measurements below as failure evidence; the browser CPU target remains unmet by an accepted voice.

A separate compact Pocket TTS 18M FP32 clone completed the same 60-word input in **4.74–4.82 seconds** on this laptop's browser CPU, one WASM thread, with **147–154 ms** to first streamed audio and zero words missed by the offline transcription screen. This changes the underlying model and failed speaker-identity acceptance. It is not a compressed version of Madhan-6 and is not selected by the application.

The fixed-voice experiment contains approximately 73.3 MB of synthesis assets and a 311 KB prepared reference profile, plus metadata/runtime/tokenizer assets. Loading that profile reproduced the review clips exactly in a non-isolated browser context, without an enrollment encoder, original recording, installed service or GPU inference. An INT8 variant halved synthesis asset bytes but introduced three word errors on the paragraph and is not selected. The GPU-resident F5 experiment produced no useful isolated improvement and remains benchmark-only. See the [CPU report](../../benchmark-results/browser-local-20261119/REPORT.md) and [voice comparison](../../benchmark-results/browser-local-20261119/voice-comparison.html). Do not integrate the rejected compact voice.

## Model terms

The [pinned F5 base model](https://huggingface.co/SWivid/F5-TTS/blob/84e5a410d9cead4de2f847e7c9369a6440bdfaca/README.md) is **CC BY-NC 4.0**; the adapted voice retains that non-commercial restriction. F5 source code is MIT. [Vocos](https://huggingface.co/charactr/vocos-mel-24khz) is MIT. Application code licensing does not replace model terms.

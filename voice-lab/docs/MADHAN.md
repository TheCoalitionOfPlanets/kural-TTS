# Madhan-6 browser voice

Choose **Madhan** in the header voice menu. Hugo remains the initial voice. Madhan downloads its model only when selected, then synthesizes locally through ONNX Runtime Web. The Vercel application neither bundles these weights nor runs F5 inference on a server.

Madhan requires hardware WebGPU with `shader-f16`, a current compatible browser, a roughly **740 MB** initial download, and substantial available memory. Unsupported devices receive an error before the large download; Hugo and Jack remain available. This voice is experimental and can be much slower than the existing voices. There is no automatic CPU fallback for F5.

## Artifacts and privacy

- Public browser model: [Dijo-404/madhan-6-browser](https://huggingface.co/Dijo-404/madhan-6-browser).
- Original private archive: [Dijo-404/madhan-6-f5-tts](https://huggingface.co/Dijo-404/madhan-6-f5-tts), revision `319a586c23a5139a660ea92ce4a76ebfc85e6d04`.
- Local original bundle: `/home/dj/projects/cdc/kural-3000/train/voices/madhanraj/models/madhan-6/`.
- Selected checkpoint SHA-256: `0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf`.

The original bundle was copied from CDC to the laptop, verified against every `model.json` hash, and uploaded from the laptop. The original checkpoint and genuine recording remain private. The public download contains derived reference mel features and their transcript/vocabulary; these are downloadable speaker conditioning, not a secret or a guarantee against voice reuse. No Hugging Face token is shipped to visitors.

The application pins public revision `3b9ebb205a5a511392b34c1af47b92fa5a350f0f` in `lib/madhan.worker.ts`. The four browser assets total **741,696,446 bytes**. The manifest records each graph/conditioning file's size and SHA-256. Downloads, including cached files, are verified before use. Cache quota failures do not prevent inference; storage eviction may require another download.

## Inference

The model is **F5TTS_v1_Base**, raw weights at **5,000 updates**. It is a separate architecture from Hugo and Jack and cannot use their KittenTTS worker or voice embeddings.

1. Download the float16 diffusion graph, float32 Vocos spectral decoder, and derived conditioning.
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

## Model terms

The [pinned F5 base model](https://huggingface.co/SWivid/F5-TTS/blob/84e5a410d9cead4de2f847e7c9369a6440bdfaca/README.md) is **CC BY-NC 4.0**; the adapted voice retains that non-commercial restriction. F5 source code is MIT. [Vocos](https://huggingface.co/charactr/vocos-mel-24khz) is MIT. Application code licensing does not replace model terms.

# Third-party components

- [KittenTTS](https://github.com/KittenML/KittenTTS): upstream inference strategy and vocabulary; Apache-2.0.
- [KittenTTS Nano 0.8](https://huggingface.co/KittenML/kitten-tts-nano-0.8): model and voice embeddings, downloaded by the browser from revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Refer to its model card for model terms.
- [ONNX Runtime](https://github.com/microsoft/onnxruntime): browser inference runtime; MIT.
- [phonemizer.js](https://github.com/xenova/phonemizer.js): browser phonemization wrapper; Apache-2.0. It embeds [eSpeak NG](https://github.com/espeak-ng/espeak-ng), whose own source and license are available upstream.
- [fflate](https://github.com/101arrowz/fflate): voice archive decompression; MIT.
- [Tokenizers.js](https://github.com/huggingface/tokenizers.js) (`@huggingface/tokenizers`): Qwen text tokenization for the fine-tuned voices; Apache-2.0.
- `lib/kural-onnx.mjs` comes from the Kural 4000 browser runtime for the pinned WaveKat Qwen ONNX graph layout.

Other framework dependencies and their license files are included in the npm dependency tree. The generated worker retains bundled legal comments. `public/licenses/` includes the bundled speech components' available notices.

- [Qwen3-TTS 12Hz 0.6B Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base), revision `5d83992436eae1d760afd27aff78a71d676296fc`: base model for all Qwen voices; Apache-2.0. Kavi's browser weights are [Fusor's Q7 bundle](https://huggingface.co/fusorlabs/qwen3-tts-12hz-0.6b-base-web/tree/5b70db4fa8c56549063892c301a2d8131e7b5d07), unchanged from that release. Madhan-tuned and Kavi-tuned use Kural 4000 fine-tuned checkpoints of this model from [Dijo-404/madhan-tts-finetuned](https://huggingface.co/Dijo-404/madhan-tts-finetuned) and [Dijo-404/kavi-tts-finetuned](https://huggingface.co/Dijo-404/kavi-tts-finetuned), exported to ONNX; see each model card for terms.
- [qwen3-tts-wasm](https://github.com/fusor-rs/qwen3-tts-wasm) and [fusor-ai](https://github.com/fusor-rs/fusor-ai): browser WebAssembly runtime and host helpers; MIT. Exact runtime files, revisions, sizes, and SHA-256 hashes are recorded in `scripts/qwen-runtime.json`. The runtime's license is staged as `public/qwen-browser/RUNTIME-LICENSE.txt`.
- Madhan and Kavi reference recordings/transcripts are personal voice data. Their HF packages do not grant a redistribution license for those references. A hosted browser voice must receive its reference (Kavi's `reference.json`, or the reference codes in each fine-tuned `onnx/profile.json`), which visitors can inspect or save.

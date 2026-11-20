# Third-party components

- [KittenTTS](https://github.com/KittenML/KittenTTS): upstream inference strategy and vocabulary; Apache-2.0.
- [KittenTTS Nano 0.8](https://huggingface.co/KittenML/kitten-tts-nano-0.8): model and voice embeddings, downloaded by the browser from revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Refer to its model card for model terms.
- [ONNX Runtime](https://github.com/microsoft/onnxruntime): browser inference runtime; MIT.
- [phonemizer.js](https://github.com/xenova/phonemizer.js): browser phonemization wrapper; Apache-2.0. It embeds [eSpeak NG](https://github.com/espeak-ng/espeak-ng), whose own source and license are available upstream.
- [fflate](https://github.com/101arrowz/fflate): voice archive decompression; MIT.
- [F5-TTS](https://github.com/SWivid/F5-TTS), source commit `600e5fdfbf319f84735557aca80a7aaf60d487e6`: Madhan-6 architecture/export source; MIT code. The [base model weights](https://huggingface.co/SWivid/F5-TTS/tree/84e5a410d9cead4de2f847e7c9369a6440bdfaca) and the adapted [Madhan browser model](https://huggingface.co/Dijo-404/madhan-6-browser) are CC BY-NC 4.0, not covered by this repository's code license.
- [Vocos](https://github.com/gemelo-ai/vocos) and [Vocos mel-24kHz weights](https://huggingface.co/charactr/vocos-mel-24khz): Madhan's frozen spectral decoder; MIT. The browser ISTFT reconstructs its output without external waveform processing.

Other framework dependencies and their license files are included in the npm dependency tree. The generated worker retains bundled legal comments. `public/licenses/` includes the bundled speech components' available notices.

- [Qwen3-TTS 12Hz 0.6B Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base), revision `5d83992436eae1d760afd27aff78a71d676296fc`: reference-based Madhan and Kavi voice cloning; Apache-2.0. The selected browser weights are [Fusor's Q7 bundle](https://huggingface.co/fusorlabs/qwen3-tts-12hz-0.6b-base-web/tree/5b70db4fa8c56549063892c301a2d8131e7b5d07), unchanged from that release. This is separate from the older F5 Madhan-6 model above.
- [qwen3-tts-wasm](https://github.com/fusor-rs/qwen3-tts-wasm) and [fusor-ai](https://github.com/fusor-rs/fusor-ai): browser WebAssembly runtime and host helpers; MIT. Exact runtime files, revisions, sizes, and SHA-256 hashes are recorded in `scripts/qwen-runtime.json`. The runtime's license is staged as `public/qwen-browser/RUNTIME-LICENSE.txt`.
- Madhan and Kavi reference recordings/transcripts are personal voice data. Their private HF packages do not grant a redistribution license for those references. A hosted browser clone must receive its reference, which visitors can inspect or save; private HF storage protects the repository, not references delivered to browsers.

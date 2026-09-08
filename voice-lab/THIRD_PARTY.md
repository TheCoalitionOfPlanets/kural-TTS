# Third-party components

- [KittenTTS](https://github.com/KittenML/KittenTTS): upstream inference strategy and vocabulary; Apache-2.0.
- [KittenTTS Nano 0.8](https://huggingface.co/KittenML/kitten-tts-nano-0.8): model and voice embeddings, downloaded by the browser from revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Refer to its model card for model terms.
- [ONNX Runtime](https://github.com/microsoft/onnxruntime): browser inference runtime; MIT.
- [phonemizer.js](https://github.com/xenova/phonemizer.js): browser phonemization wrapper; Apache-2.0. It embeds [eSpeak NG](https://github.com/espeak-ng/espeak-ng), whose own source and license are available upstream.
- [fflate](https://github.com/101arrowz/fflate): voice archive decompression; MIT.

Other framework dependencies and their license files are included in the npm dependency tree. The generated worker retains bundled legal comments. `public/licenses/` includes the bundled speech components' available notices.

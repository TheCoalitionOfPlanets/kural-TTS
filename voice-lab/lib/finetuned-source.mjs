// Fine-tuned Kural Qwen3-TTS 0.6B voices, served as browser ONNX bundles (int4 talker, fp32 vocoder)
// from each model's onnx/ folder at a pinned Hugging Face revision.
export const FINETUNED_VOICES={
  madhan:{label:'Madhan-tuned',repo:'Dijo-404/madhan-tts-finetuned',revision:'860b983cd1f5e95ae08e5a1a54408d22be3ebb48',bytes:1866571674},
  kavi:{label:'Kavi-tuned',repo:'Dijo-404/kavi-tts-finetuned',revision:'57fde6c5635136d5d3c81c6e497d0fc24de83e25',bytes:1866566883},
};
export const finetunedBundleUrl=voice=>`https://huggingface.co/${voice.repo}/resolve/${voice.revision}/onnx/`;

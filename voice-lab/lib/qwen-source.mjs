// Madhan-tuned and Kavi-tuned are Kural 4000 fine-tuned Qwen3-TTS 12Hz 0.6B checkpoints compiled into
// Fusor Q7 bundles (qwen3-tts-wasm 815d5be, fusor-ai 33b1c20, the runtime in scripts/qwen-runtime.json).
// Each voice speaks from its own reference profile, as the fine-tuning did.
export const QWEN_VOICES={
  madhan:{
    label:'Madhan-tuned',
    model:{repo:'Dijo-404/madhan-tts-finetuned',revision:'2140bc6ed1a809e62b928f1b65d42565df245f1f'},
    profile:{repo:'Dijo-404/madhan-tts',revision:'1373b2e282f691eec2fa57e5c9bb9138d76d91ec',bytes:1548500,sha256:'3f77d4fb2ff52c9a023cf3fd676ec6dc8acfb390950222e8672db8fdbe7eaa6d'},
  },
  kavi:{
    label:'Kavi-tuned',
    model:{repo:'Dijo-404/kavi-tts-finetuned',revision:'35de229e4a93e7d683bba9534ee0b8f9e85e566d'},
    profile:{repo:'Dijo-404/kavi-tts',revision:'22c57bf75a629ca7087bfb869dc0d585dabbeabe',bytes:1309130,sha256:'f5153086de4ac831bf6821c32841f1737a382a1b36aa520d8b826869498f747d'},
  },
};
/** @param {unknown} key */
export const qwenVoice=key=>key==='madhan'||key==='kavi'?QWEN_VOICES[key]:undefined;
/** @param {typeof QWEN_VOICES.madhan} voice */
export const qwenModelUrl=voice=>`https://huggingface.co/${voice.model.repo}/resolve/${voice.model.revision}/q7/`;

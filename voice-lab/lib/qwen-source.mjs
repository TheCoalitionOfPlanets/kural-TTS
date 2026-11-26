// Kavi uses the pinned, unmodified Fusor Q7 model with its reference profile.
export const QWEN_MODEL={
  repo:'fusorlabs/qwen3-tts-12hz-0.6b-base-web',
  revision:'5b70db4fa8c56549063892c301a2d8131e7b5d07',
};
export const QWEN_MODEL_URL=`https://huggingface.co/${QWEN_MODEL.repo}/resolve/${QWEN_MODEL.revision}/`;
export const QWEN_VOICES={
  kavi:{repo:'Dijo-404/kavi-tts',revision:'22c57bf75a629ca7087bfb869dc0d585dabbeabe',bytes:1309130,sha256:'f5153086de4ac831bf6821c32841f1737a382a1b36aa520d8b826869498f747d'},
};

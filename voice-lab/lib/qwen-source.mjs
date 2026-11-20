// Both voices use the same pinned, unmodified Fusor Q7 model.
export const QWEN_MODEL={
  repo:'fusorlabs/qwen3-tts-12hz-0.6b-base-web',
  revision:'5b70db4fa8c56549063892c301a2d8131e7b5d07',
};
export const QWEN_MODEL_URL=`https://huggingface.co/${QWEN_MODEL.repo}/resolve/${QWEN_MODEL.revision}/`;
export const QWEN_VOICES={
  madhan:{repo:'Dijo-404/madhan-tts',revision:'8bf909898e71b83ba169eaa3f093762c85d38ad9',bytes:1548500,sha256:'3f77d4fb2ff52c9a023cf3fd676ec6dc8acfb390950222e8672db8fdbe7eaa6d'},
  kavi:{repo:'Dijo-404/kavi-tts',revision:'a97470c29a9e45206cd9331bb09b0f7fc304b840',bytes:1309130,sha256:'f5153086de4ac831bf6821c32841f1737a382a1b36aa520d8b826869498f747d'},
};

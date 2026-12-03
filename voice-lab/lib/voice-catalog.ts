export type VoiceDefinition = {
  id:string;name:string;detail:string;engine:'kitten-tts-0.8'|'kitten-tts-2'|'qwen';
  speaker?:string;folder?:string;revision?:string;downloadMB?:number;
};
export type VoiceCatalog = {version:1;defaultVoice:string|null;voices:VoiceDefinition[];issues:{folder:string;error:string}[]};

/** Routing depends on the engine's contract, never on a voice's display name. */
export function voiceWorker(voice:VoiceDefinition,{native=false,gpu=false}={}) {
  if(voice.engine==='kitten-tts-2')return '/engine/onnx-voice.worker.js?'+new URLSearchParams({folder:voice.folder!,name:voice.name,revision:voice.revision!,downloadMB:String(voice.downloadMB??0)});
  if(voice.engine==='qwen')return '/engine/qwen-browser.worker.js';
  return native?'/engine/native.worker.js':gpu?'/engine/webgpu.worker.js':'/engine/tts.worker.js';
}

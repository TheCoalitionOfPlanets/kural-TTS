export type Mode = 'original' | 'enhanced';
export type Trial = { mode:Mode; repeat:number; firstMs:number; totalMs:number; duration:number; rtf:number; chunkCount:number; queueGapMs:number; text:string; chunks:string[]; };
export type Result = { mode:Mode; trials:Trial[]; firstMs:number; totalMs:number; duration:number; rtf:number; pcm:Float32Array; url:string; };
export type EngineInfo = { model:string; revision:string; provider:string; threads:number; sampleRate:number; loadMs:number; cached:boolean; warmed:boolean; isolated?:boolean; requestedProvider?:'wasm'|'webgpu';fallbackReason?:string;gpu?:{vendor:string;architecture:string;isFallbackAdapter:boolean;features:string[]}; };
export type SpeechConfiguration={mode:'browser'|'native';ready?:boolean;info?:EngineInfo;error?:string};
export type GenerationTimings = {planMs:number;phonemizeMs:number;tensorMs:number;inferenceMs:number;shapeMs:number;assemblyMs:number;queueMs?:number;ipcMs?:number;encodeMs?:number;serverMs?:number;httpAndDecodeMs?:number};
export type GenerateRequest = {job:string;text:string;voice:string;speed:number;measure?:boolean;continuation?:boolean};
export type WorkerReply = { type:'loading'; progress:number; message:string } | {type:'ready'|'backend';info:EngineInfo} | {type:'chunk';job:string;chunk:Float32Array;index:number;count:number} | {type:'complete';job:string;pcm:Float32Array;timings?:GenerationTimings;provider?:string} | {type:'error';message:string;job?:string};

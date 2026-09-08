export type Mode = 'original' | 'enhanced';
export type Trial = { mode:Mode; repeat:number; firstMs:number; totalMs:number; duration:number; rtf:number; chunkCount:number; queueGapMs:number; text:string; chunks:string[]; };
export type Result = { mode:Mode; trials:Trial[]; firstMs:number; totalMs:number; duration:number; rtf:number; pcm:Float32Array; url:string; };
export type EngineInfo = { model:string; revision:string; provider:string; threads:number; sampleRate:number; loadMs:number; cached:boolean; warmed:boolean; };
export type WorkerReply = { type:'loading'; progress:number; message:string; } | {type:'ready';info:EngineInfo} | {type:'trial';trial:Trial;pcm?:Float32Array} | {type:'chunk';mode:Mode;chunk:Float32Array;index:number;count:number;repeat:number} | {type:'complete';job:string} | {type:'error';message:string} | {type:'progress';completed:number;total:number;mode:Mode};

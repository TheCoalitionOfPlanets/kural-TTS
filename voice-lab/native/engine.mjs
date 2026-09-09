import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createSpeechInputs,aliases,MODEL,REVISION,parseSpeechRequest,shapePhrase} from '../outputs/native/pipeline.mjs';
import {NativeRuntime} from './runtime.mjs';
import {ServiceError} from './scheduler.mjs';

const modelHash='320564d2615f235de972ca27a7f39551c94185cfa24ca85b07a29084135f1e5e';
const archiveHash='8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const throwIfCancelled=signal=>{if(signal?.aborted)throw new ServiceError(499,'Request cancelled.');};

export function validateRequest(value){
  try{return parseSpeechRequest(value);}catch(error){throw new ServiceError(400,error.message);}
}

export class NativeEngine {
  constructor(config){this.config=config;this.ready=false;this.runtime=null;}
  async initialize(){
    const started=performance.now();
    const [model,archive]=await Promise.all([readFile(this.config.model),readFile(this.config.archive)]);
    if(sha(model)!==modelHash||sha(archive)!==archiveHash)throw new Error('The model or voice archive does not match the pinned revision.');
    this.prepare=createSpeechInputs(archive.buffer.slice(archive.byteOffset,archive.byteOffset+archive.byteLength));
    this.runtime=new NativeRuntime(this.config);
    try{
      const session=await this.runtime.request({type:'configure',threads:this.config.threads,spinning:this.config.spinning});
      // Warm all voice paths before the service reports readiness.
      for(const voice of Object.keys(aliases))await this.synthesize(validateRequest({text:'Your voice is ready.',voice,speed:1}));
      this.info={model:MODEL,revision:REVISION,modelSha256:modelHash,voicesSha256:archiveHash,provider:'Native CPU',threads:this.config.threads,spinning:this.config.spinning,sampleRate:24000,loadMs:performance.now()-started,sessionLoadMs:session.loadMs,cached:true,warmed:true,voices:Object.keys(aliases),runtime:this.runtime.environment.onnxruntime};
      this.ready=true;
    }catch(error){this.close();throw error;}
  }
  get healthy(){return this.ready&&!this.runtime.failed;}
  async synthesize(input,signal){
    const started=performance.now(),pieces=[];
    const timings={phonemizeMs:0,tensorMs:0,inferenceMs:0,ipcMs:0,shapeMs:0,assemblyMs:0};
    for(let index=0;index<input.plan.phrases.length;index++){
      throwIfCancelled(signal);const phrase=input.plan.phrases[index];
      let prepared;try{prepared=await this.prepare(phrase.text,input.voice,input.speed);}catch(error){throw new ServiceError(400,error.message);}
      throwIfCancelled(signal);timings.phonemizeMs+=prepared.phonemizeMs;timings.tensorMs+=prepared.tensorMs;
      const rpcStart=performance.now(),feeds={},hashes={};
      for(const [name,tensor] of Object.entries(prepared.inputs)){
        const data=Buffer.from(tensor.data.buffer,tensor.data.byteOffset,tensor.data.byteLength);
        hashes[name]=sha(data);feeds[name]={type:tensor.type,dims:tensor.dims,base64:data.toString('base64')};
      }
      const result=await this.runtime.request({type:'infer',feeds});
      throwIfCancelled(signal);
      for(const name of Object.keys(hashes))if(hashes[name]!==result.inputSha256[name])throw new Error('Native tensor integrity check failed.');
      const bytes=Buffer.from(result.pcm,'base64');
      const raw=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
      timings.inferenceMs+=result.inferenceMs;timings.ipcMs+=performance.now()-rpcStart-result.inferenceMs;
      const shapeStart=performance.now();pieces.push(shapePhrase(raw,phrase.boundary,input.speed,!input.continuation&&index===input.plan.phrases.length-1));timings.shapeMs+=performance.now()-shapeStart;
    }
    throwIfCancelled(signal);
    const assemblyStart=performance.now();
    const samples=pieces.reduce((count,pcm)=>count+pcm.length,0);
    if(!samples||samples>24000*240)throw new ServiceError(422,'The generated audio is too long. Please use less text.');
    const pcm=new Float32Array(samples);let offset=0;
    for(const piece of pieces){pcm.set(piece,offset);offset+=piece.length;}
    timings.assemblyMs=performance.now()-assemblyStart;
    let peak=0;for(const value of pcm){if(!Number.isFinite(value))throw new Error('Invalid generated audio.');peak=Math.max(peak,Math.abs(value));}
    if(peak<.001)throw new Error('The model produced silent audio.');
    timings.pipelineMs=performance.now()-started;
    return {pcm,timings,phrases:pieces.length};
  }
  close(){this.ready=false;this.runtime?.close();}
}

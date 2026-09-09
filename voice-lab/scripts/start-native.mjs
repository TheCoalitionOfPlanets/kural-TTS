import './build-native.mjs';
import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {availableParallelism} from 'node:os';
import {createSpeechServer} from '../native/http.mjs';
const {NativeEngine,validateRequest}=await import('../native/engine.mjs');

const snapshot='../.cache/repo-review/models/models--KittenML--kitten-tts-nano-0.8/snapshots/7a1db645b1f3ab9420761d87428e042b9cec3f26/';
const {values}=parseArgs({allowNegative:true,options:{
  python:{type:'string',default:process.env.KURAL_PYTHON??'../.cache/python312/python.exe'},
  model:{type:'string',default:process.env.KURAL_MODEL??snapshot+'kitten_tts_nano_v0_8.onnx'},
  archive:{type:'string',default:process.env.KURAL_VOICES??snapshot+'voices.npz'},
  host:{type:'string',default:'127.0.0.1'},port:{type:'string',default:process.env.PORT??'4320'},
  threads:{type:'string',default:process.env.KURAL_THREADS??String(Math.min(4,availableParallelism()))},
  spinning:{type:'boolean',default:false},'max-pending':{type:'string',default:'3'},'max-queue-ms':{type:'string',default:'2000'},
}});
const integer=(name,min,max)=>{const value=Number(values[name]);if(!Number.isInteger(value)||value<min||value>max)throw Error('Invalid '+name);return value;};
const port=integer('port',1,65535),threads=integer('threads',1,availableParallelism());
const maxPending=integer('max-pending',0,32),maxQueueMs=integer('max-queue-ms',1,10000);
const token=process.env.KURAL_NATIVE_TOKEN??'';
if(!['127.0.0.1','::1','localhost'].includes(values.host)&&token.length<32)throw Error('A non-loopback listener requires KURAL_NATIVE_TOKEN with at least 32 characters.');
const engine=new NativeEngine({python:resolve(values.python),model:resolve(values.model),archive:resolve(values.archive),threads,spinning:values.spinning});
const {server}=createSpeechServer(engine,validateRequest,{token,maxPending,maxQueueMs});
const stop=()=>{server.close();server.closeAllConnections();engine.close();};
process.once('SIGINT',stop);process.once('SIGTERM',stop);
try{await engine.initialize();server.listen(port,values.host,()=>console.log(JSON.stringify({url:'http://'+values.host+':'+port,ready:true,threads,spinning:values.spinning,loadMs:Math.round(engine.info.loadMs),maxPending,maxQueueMs})));}
catch(error){stop();console.error(error.message);process.exitCode=1;}
server.on('error',error=>{stop();console.error(error.message);process.exitCode=1;});

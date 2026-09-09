import * as ort from 'onnxruntime-web/wasm';
import { startSpeechWorker } from './tts-engine';
startSpeechWorker(ort,'wasm');

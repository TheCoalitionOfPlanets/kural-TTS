import * as ort from 'onnxruntime-web/webgpu';
import { startSpeechWorker } from './tts-engine';
startSpeechWorker(ort,'webgpu');

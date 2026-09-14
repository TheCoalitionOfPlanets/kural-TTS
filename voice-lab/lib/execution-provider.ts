/** ONNX Runtime Web execution providers the browser worker can start. */
export type ExecutionProvider = 'wasm' | 'webgpu' | 'webgl';
/** 'auto' keeps the deployed default: the native service when configured, WebAssembly otherwise. */
export type ProviderChoice = 'auto' | ExecutionProvider;

export const PROVIDER_CHOICES:ProviderChoice[]=['auto','wasm','webgpu','webgl'];
export const PROVIDER_LABELS:Record<ExecutionProvider,string>={wasm:'WebAssembly CPU',webgpu:'WebGPU',webgl:'WebGL'};

/** Operators the pinned Nano model needs that ONNX Runtime Web's WebGL provider does not implement.
 * WebGL is also float32-only while `input_ids` is int64, and unlike WebGPU it is a standalone
 * backend with no CPU fallback, so session creation fails outright rather than running slowly.
 * The switch still attempts WebGL and reports this list when the attempt fails. */
export const WEBGL_MISSING_OPS=['ConcatFromSequence','ConstantOfShape','CumSum','Expand','If','LSTM','LayerNormalization','Loop','RandomNormalLike','RandomUniformLike','Range','Round','ScatterElements','ScatterND','SequenceAt','SequenceEmpty','SequenceInsert','SplitToSequence','TopK','Where'];

export type ProviderSupport={webgpu:boolean;webgl:boolean};
/** `note` explains any difference between the requested and selected provider. */
export type ProviderPlan={provider:ExecutionProvider;requested:ProviderChoice;note?:string};

export function normalizeProviderChoice(value:unknown):ProviderChoice {
  return PROVIDER_CHOICES.includes(value as ProviderChoice)?value as ProviderChoice:'auto';
}

/** Choose the provider to attempt first. Unavailable hardware resolves to WebAssembly here;
 * a provider that exists but cannot run this model is only discovered at session creation. */
export function planExecutionProvider(requested:ProviderChoice,support:ProviderSupport):ProviderPlan {
  const choice=normalizeProviderChoice(requested);
  if(choice==='auto'||choice==='wasm')return {provider:'wasm',requested:choice};
  if(choice==='webgpu'&&!support.webgpu)
    return {provider:'wasm',requested:choice,note:'This browser has no WebGPU adapter, so speech is running on the WebAssembly CPU provider. WebGPU needs a current Chrome, Edge, or Safari on supported hardware.'};
  if(choice==='webgl'&&!support.webgl)
    return {provider:'wasm',requested:choice,note:'This browser exposes no WebGL2 context, so speech is running on the WebAssembly CPU provider.'};
  return {provider:choice,requested:choice};
}

/** A user-facing reason for a provider that started but could not run this model. */
export function describeProviderFailure(provider:ExecutionProvider,error:unknown):string {
  const detail=error instanceof Error?error.message:String(error);
  if(provider==='webgl')
    return `WebGL cannot run this model, so speech fell back to the WebAssembly CPU provider. The model uses ${WEBGL_MISSING_OPS.length} operators the WebGL provider does not implement (${WEBGL_MISSING_OPS.join(', ')}), and its int64 token input, which WebGL does not support. ONNX Runtime reported: ${detail}`;
  if(provider==='webgpu')
    return `WebGPU could not run this model on this device, so speech fell back to the WebAssembly CPU provider. ONNX Runtime reported: ${detail}`;
  return detail;
}

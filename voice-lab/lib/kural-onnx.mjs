// Browser runtime for the pinned WaveKat Qwen ONNX graph layout.
// From kural-4000 browser/src/kural-onnx.mjs (17360b0): the tokenizer uses the dependency-free
// @huggingface/tokenizers, and large assets go through fetchBytes so the worker can cache them.
import * as ort from "onnxruntime-web/webgpu";
import { Tokenizer } from "@huggingface/tokenizers";

/** @type {(pcm: Float32Array, sampleRate: number) => unknown} */
const ignoreChunk = () => {};
const graphs = ["talker_prefill", "talker_decode", "code_predictor", "vocoder"];
const hop = 1920;

async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Model asset ${url} returned ${response.status}`);
  return response;
}

function readFloatTable(buffer) {
  const view = new DataView(buffer);
  if (view.getUint8(0) !== 0x93 || new TextDecoder().decode(new Uint8Array(buffer, 1, 5)) !== "NUMPY") {
    throw new Error("Invalid Qwen embedding file");
  }
  const version = view.getUint8(6);
  const start = version === 1 ? 10 : 12;
  const size = version === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const header = new TextDecoder().decode(new Uint8Array(buffer, start, size));
  if (!header.includes("'<f4'") || !header.includes("'fortran_order': False")) {
    throw new Error("Unsupported embedding layout");
  }
  return new Float32Array(buffer, start + size);
}

const floats = (data, shape) => new ort.Tensor("float32", data, shape);
const ints = (data, shape) => new ort.Tensor("int64", BigInt64Array.from(data, BigInt), shape);
const dispose = (object) => { for (const tensor of Object.values(object)) tensor.dispose(); };

function stack(tensors) {
  const first = tensors[0];
  const data = new Float32Array(tensors.length * first.data.length);
  tensors.forEach((tensor, i) => data.set(tensor.data, i * first.data.length));
  return floats(data, [tensors.length, ...first.dims]);
}

function addInto(target, values) {
  for (let i = 0; i < target.length; i++) target[i] += values[i];
  return target;
}

function sample(data, start, count, random, temperature, topK, adjust) {
  const scores = [];
  for (let id = 0; id < count; id++) {
    const score = adjust ? adjust(data[start + id], id) : data[start + id];
    if (Number.isFinite(score)) scores.push([score, id]);
  }
  const top = scores.sort((a, b) => b[0] - a[0]).slice(0, topK);
  if (!top.length) throw new Error("Qwen produced no valid codec token");
  if (temperature === 0) return top[0][1];
  const weights = top.map(([score]) => Math.exp((score - top[0][0]) / temperature));
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < top.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return top[i][1];
  }
  return top.at(-1)[1];
}

export async function loadKuralOnnx(base, { provider = "webgpu", variant = "int4", threads = 4, onDispatch,
  fetchBytes = async (url) => (await get(url)).arrayBuffer() } = {}) {
  if (!["webgpu", "wasm"].includes(provider) || !["int4", "fp32"].includes(variant)) {
    throw new Error("Unsupported ONNX provider or precision");
  }
  const root = new URL(String(base).replace(/\/?$/, "/"), self.location.href);
  const asset = (path) => new URL(path, root).href;
  const json = async (path) => (await get(asset(path))).json();
  const [config, profile, bundle] = await Promise.all(["config.json", "profile.json", "bundle.json"].map(json));
  if (bundle.format !== "kural-qwen-onnx-v1") throw new Error("Unsupported Kural ONNX bundle");
  if (provider === "webgpu") {
    if (!navigator.gpu) throw new Error("WebGPU is unavailable");
    if (onDispatch) ort.env.webgpu.profiling = { mode: "default", ondata: onDispatch };
  }
  ort.env.wasm.numThreads = threads;
  const tokenizer = new Tokenizer(...await Promise.all(["tokenizer/tokenizer.json",
    "tokenizer/tokenizer_config.json"].map(json)));
  const sessions = {};
  const table = async (name) => readFloatTable(await fetchBytes(asset(`embeddings/${name}.npy`)));
  let text, textScales, codecTable, residualTables;
  const residualGroups = config.talker_num_code_groups - 1;
  try {
    for (const name of graphs) {
      const key = `${variant}/${name}.onnx`;
      const externalData = await Promise.all((bundle.external_data[key] ?? []).map(async (path) => ({
        path, data: new Uint8Array(await fetchBytes(asset(`${variant}/${path}`))),
      })));
      sessions[name] = await ort.InferenceSession.create(new Uint8Array(await fetchBytes(asset(key))), {
        executionProviders: [provider], externalData,
      });
    }
    const bytes = async (name) => fetchBytes(asset(`embeddings/${name}`));
    [text, textScales, codecTable, residualTables] = await Promise.all([
      bytes("text_projected.i8").then((data) => new Int8Array(data)),
      bytes("text_projected_scales.f32").then((data) => new Float32Array(data)),
      table("talker_codec_embedding"),
      Promise.all(Array.from({ length: residualGroups }, (_, i) => table(`cp_codec_embedding_${i}`))),
    ]);
  } catch (error) {
    await Promise.all(Object.values(sessions).map((session) => session.release()));
    throw error;
  }
  const hidden = config.talker_hidden_size;
  const row = (matrix, width, id) => matrix.subarray(id * width, (id + 1) * width);
  const codec = (id) => row(codecTable, hidden, id);
  const residual = (index, id) => row(residualTables[index], hidden, id);
  const textRow = (id) => {
    if (!Number.isInteger(id) || id < 0 || id >= textScales.length) throw new Error("Invalid Qwen text token");
    return Float32Array.from(row(text, hidden, id), (value) => value * textScales[id]);
  };
  const pad = textRow(config.tts_pad_token_id);
  const frame = (tokens) => {
    const values = codec(tokens[0]).slice();
    for (let group = 0; group < residualGroups; group++) addInto(values, residual(group, tokens[group + 1]));
    return addInto(values, pad);
  };
  const positions = (start, end) => {
    const values = Array.from({ length: end - start }, (_, i) => start + i);
    return ints([...values, ...values, ...values], [3, 1, values.length]);
  };
  const mask = (length) => ints(Array(length).fill(1), [1, length]);

  async function generate(sentence, { onChunk = ignoreChunk, random = Math.random,
    signal = /** @type {AbortSignal | undefined} */ (undefined), maxFrames = 512,
    temperature = 0.7, topK = 50, chunkFrames = 12 } = {}) {
    if (!sentence.trim() || !Number.isInteger(chunkFrames) || chunkFrames < 2) throw new Error("Invalid synthesis request");
    const ids = tokenizer.encode(`<|im_start|>assistant\n${sentence}<|im_end|>\n<|im_start|>assistant\n`, { add_special_tokens: false }).ids;
    const prefix = ids.slice(0, 3).map(textRow);
    const tags = [config.codec_think_id, config.codec_think_bos_id,
      config.codec_language_id.english, config.codec_think_eos_id];
    prefix.push(...tags.map((id) => addInto(codec(id).slice(), pad)),
      addInto(Float32Array.from(profile.speaker_embedding), pad),
      addInto(textRow(config.tts_bos_token_id), codec(config.codec_pad_id)));
    const content = [...profile.reference_ids, ...ids.slice(3, -5), config.tts_eos_token_id];
    prefix.push(...content.map((id) => addInto(textRow(id), codec(config.codec_pad_id))),
      addInto(codec(config.codec_bos_id).slice(), pad), ...profile.reference_codes.map(frame));
    const prefill = new Float32Array(prefix.length * hidden);
    prefix.forEach((values, i) => prefill.set(values, i * hidden));
    let pos = prefix.length;
    const prompt = { inputs_embeds: floats(prefill, [1, pos, hidden]),
      attention_mask: mask(pos), position_ids: positions(0, pos) };
    let talker;
    let keys, values;
    const codes = profile.reference_codes.slice();
    let played = codes.length;
    let stopped = false;
    const seen = new Set();
    const eos = config.codec_eos_token_id;
    const vocab = config.talker_vocab_size;
    async function emit() {
      if (played === codes.length) return;
      // The causal decoder uses the same 25-frame left context as upstream Qwen.
      const start = Math.max(0, played - 25);
      const length = codes.length - start;
      const data = new BigInt64Array(config.talker_num_code_groups * length);
      for (let i = 0; i < length; i++) {
        for (let g = 0; g < config.talker_num_code_groups; g++) data[g * length + i] = BigInt(codes[start + i][g]);
      }
      const input = { codes: new ort.Tensor("int64", data, [1, config.talker_num_code_groups, length]) };
      let audio;
      try {
        audio = await sessions.vocoder.run(input);
        const pcm = audio[sessions.vocoder.outputNames[0]].data;
        if (pcm.length !== length * hop) throw new Error("Unexpected Qwen decoder sample count");
        await onChunk(pcm.slice((played - start) * hop), 24000);
        played = codes.length;
      } finally {
        dispose(input);
        if (audio) dispose(audio);
      }
    }
    try {
      try {
        talker = await sessions.talker_prefill.run(prompt);
      } finally {
        dispose(prompt);
      }
      const cacheNames = sessions.talker_prefill.outputNames.slice(2);
      keys = stack(cacheNames.filter((_, i) => i % 2 === 0).map((name) => talker[name]));
      values = stack(cacheNames.filter((_, i) => i % 2 === 1).map((name) => talker[name]));
      for (let step = 0; step < maxFrames; step++) {
        signal?.throwIfAborted();
        const logits = talker.logits.data;
        const token = sample(logits, logits.length - vocab, vocab, random, temperature, topK, (score, id) => {
          if (id === eos) return step < 2 ? -Infinity : score;
          if (id >= vocab - 1024) return -Infinity;
          return seen.has(id) ? (score > 0 ? score / 1.05 : score * 1.05) : score;
        });
        if (token === eos) {
          stopped = true;
          break;
        }
        seen.add(token);
        const fallback = talker.hidden_states.data;
        const cpInput = new Float32Array(2 * hidden);
        cpInput.set(fallback.subarray(fallback.length - hidden));
        cpInput.set(codec(token), hidden);
        let input = floats(cpInput, [1, 2, hidden]);
        const empty = [config.cp_num_layers, 1, config.cp_num_kv_heads, 0, config.cp_head_dim];
        let predictor = { present_keys: floats(new Float32Array(0), empty), present_values: floats(new Float32Array(0), empty) };
        const tokens = [token];
        try {
          for (let group = 0; group < residualGroups; group++) {
            const generation = ints([group], [1]);
            const old = predictor;
            predictor = null;
            try {
              predictor = await sessions.code_predictor.run({ inputs_embeds: input, generation_steps: generation,
                past_keys: old.present_keys, past_values: old.present_values });
            } finally {
              dispose(old);
              generation.dispose();
              input.dispose();
            }
            const data = predictor.logits.data;
            const value = sample(data, data.length - config.cp_vocab_size, config.cp_vocab_size, random, temperature, topK);
            tokens.push(value);
            if (group + 1 < residualGroups) input = floats(residual(group, value), [1, 1, hidden]);
          }
        } finally {
          if (predictor) dispose(predictor);
        }
        codes.push(tokens);
        if (codes.length - played >= chunkFrames) await emit();
        const feed = { inputs_embeds: floats(frame(tokens), [1, 1, hidden]), attention_mask: mask(pos + 1),
          position_ids: positions(pos, pos + 1), past_keys: keys, past_values: values };
        if (step === 0) {
          dispose(talker);
        } else {
          talker.logits.dispose();
          talker.hidden_states.dispose();
        }
        talker = null;
        keys = values = null;
        try {
          talker = await sessions.talker_decode.run(feed);
        } finally {
          dispose(feed);
        }
        keys = talker.present_keys;
        values = talker.present_values;
        pos++;
      }
      await emit();
      return { nativeEos: stopped, frames: codes.length - profile.reference_codes.length, sampleRate: 24000 };
    } finally {
      if (talker) {
        const ownsCache = talker.present_keys === keys;
        dispose(talker);
        if (ownsCache) keys = values = null;
      }
      keys?.dispose();
      values?.dispose();
    }
  }

  return { generate, provider, release: () => Promise.all(Object.values(sessions).map((session) => session.release())) };
}

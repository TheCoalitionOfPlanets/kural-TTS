/** Shared package contract for discovery and the browser inference worker. */
export const PACKAGE_ENGINE = 'kitten-tts-2';
export const safeFolder = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
export const safeFile = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value);

/** @param {unknown} value */
export function parseVoiceMeta(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('meta.json must contain an object.');
  const meta = /** @type {Record<string, any>} */ (value);
  if (meta.engine !== undefined && meta.engine !== PACKAGE_ENGINE) throw new Error(`Unsupported engine: ${meta.engine}. Expected ${PACKAGE_ENGINE}.`);
  if (meta.sampleRate !== 24000) throw new Error('This engine requires a 24000 Hz voice.');
  if (!Number.isSafeInteger(meta.styleRows) || meta.styleRows < 1 || meta.styleRows > 100000) throw new Error('Invalid styleRows.');
  if (!meta.vocab || typeof meta.vocab !== 'object' || Array.isArray(meta.vocab) || !Object.keys(meta.vocab).length
    || Object.entries(meta.vocab).some(([symbol, id]) => [...symbol].length !== 1 || !Number.isSafeInteger(id) || Number(id) < 0)) throw new Error('Invalid phoneme vocabulary.');
  const candidates = Object.keys(meta.files ?? {}).filter(name => name.endsWith('.onnx'));
  const model = meta.model ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!safeFile(model) || !model.endsWith('.onnx')) throw new Error('Set model to the ONNX filename in meta.json.');
  for (const field of ['name', 'displayName', 'description']) {
    if (meta[field] !== undefined && (typeof meta[field] !== 'string' || !meta[field].trim() || meta[field].length > 200)) throw new Error(`Invalid ${field}.`);
  }
  return {
    engine: PACKAGE_ENGINE, model: /** @type {string} */ (model), sampleRate: 24000,
    styleRows: /** @type {number} */ (meta.styleRows), vocab: /** @type {Record<string, number>} */ (meta.vocab),
    name: /** @type {string|undefined} */ (meta.name), displayName: /** @type {string|undefined} */ (meta.displayName),
    description: /** @type {string|undefined} */ (meta.description), step: meta.step,
  };
}

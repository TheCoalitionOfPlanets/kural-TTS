/** Thread count includes the inference worker itself. More threads are not always faster. */
export function selectWasmThreads(options: {
  isolated: boolean;
  sharedMemory: boolean;
  hardwareConcurrency: number;
  requested?: number;
}): number {
  // Keep one thread until a candidate demonstrates a repeatable end-to-end gain.
  const requested = options.requested ?? 1;
  if (!Number.isInteger(requested) || requested < 1 || requested > 8) {
    throw new Error('Choose between one and eight inference threads.');
  }
  if (!options.isolated || !options.sharedMemory) return 1;
  const available = Number.isFinite(options.hardwareConcurrency)
    ? Math.max(1, Math.floor(options.hardwareConcurrency)) : 1;
  return Math.min(requested, available);
}

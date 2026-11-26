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

/** Qwen runtime threads for this many logical cores: all but one up to 4 cores, all but two above, at most 8.
 * One core always stays free so the page and audio playback are never starved. */
export function qwenThreads(cores: number): number {
  const available = Number.isFinite(cores) ? Math.max(1, Math.floor(cores)) : 1;
  return Math.max(1, Math.min(8, available - (available <= 4 ? 1 : 2)));
}

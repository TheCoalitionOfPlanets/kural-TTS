import {createVoiceScanner, writeVoiceCatalog} from './voice-catalog.mjs';

export async function refreshVoices(scan) {
  const catalog = await scan();
  if (await writeVoiceCatalog(catalog)) {
    console.log(`[voices] Discovered ${catalog.voices.length} voices.`);
    for (const issue of catalog.issues) console.warn(`[voices] ${issue.folder}: ${issue.error}`);
  }
}

if (process.argv[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  const scan = createVoiceScanner();
  await refreshVoices(scan);
  if (process.argv.includes('--watch')) {
    const tick = async () => {
      try { await refreshVoices(scan); } catch (error) { console.error('[voices]', error.message); }
      setTimeout(tick, 2000);
    };
    setTimeout(tick, 2000);
  }
}

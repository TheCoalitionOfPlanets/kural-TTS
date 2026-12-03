import {createReadStream} from 'node:fs';
import {lstat, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseVoiceMeta, safeFolder} from '../lib/voice-package.mjs';
import {QWEN_VOICES} from '../lib/qwen-source.mjs';

export const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
const configuration = JSON.parse(await readFile(new URL('../voices.config.json', import.meta.url), 'utf8'));
const configuredVoices = [...configuration.voices, ...Object.entries(QWEN_VOICES).map(([speaker, voice]) => ({
  id: 'qwen:' + speaker, name: voice.label, detail: 'Fine-tuned · runs in your browser', engine: 'qwen', speaker,
}))];

/** Cache large-file hashes between development scans; rehash whenever the file changes. */
export function createVoiceScanner() {
  const cache = new Map();
  async function asset(path, dictionary = false) {
    const stat = await lstat(path);
    if (!stat.isFile() || !stat.size) throw new Error('Expected a nonempty regular file: ' + path.split(/[\\/]/).at(-1));
    const signature = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    const previous = cache.get(path);
    if (previous?.signature === signature) return previous;
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(path)) hash.update(bytes);
    if (dictionary) {
      const lexicon = JSON.parse(await readFile(path, 'utf8'));
      if (!lexicon || ['gold', 'silver', 'cmu'].some(key => !lexicon[key] || typeof lexicon[key] !== 'object' || Array.isArray(lexicon[key]))) throw new Error('lexicon.json needs gold, silver and cmu dictionaries.');
    }
    const result = {signature, hash: hash.digest('hex'), size: stat.size};
    cache.set(path, result);
    return result;
  }
  return async function scan(directory = publicDirectory, base = configuredVoices) {
    const voices = [...base], issues = [];
    const folders = (await readdir(directory, {withFileTypes: true})).filter(entry => entry.isDirectory()).sort((a,b) => a.name.localeCompare(b.name));
    for (const folder of folders) {
      const path = join(directory, folder.name);
      try {
        const files = await readdir(path);
        if (!files.includes('meta.json') && !files.some(name => name.endsWith('.onnx'))) continue;
        if (!safeFolder(folder.name)) throw new Error('Use letters, digits, hyphens or underscores in the folder name.');
        if (!files.includes('meta.json')) throw new Error('Missing meta.json; an ONNX file alone is not a voice package.');
        await asset(join(path, 'meta.json'));
        const raw = await readFile(join(path, 'meta.json'), 'utf8');
        const meta = parseVoiceMeta(JSON.parse(raw));
        const assets = await Promise.all([asset(join(path, meta.model)), asset(join(path, 'style.bin')), asset(join(path, 'lexicon.json'), true)]);
        if (assets[1].size !== meta.styleRows * 256 * 4) throw new Error('style.bin does not match styleRows × 256 float32 values.');
        const revision = createHash('sha256').update(raw + assets.map(item => item.hash).join(':')).digest('hex').slice(0, 24);
        const name = meta.displayName ?? (meta.name ?? folder.name).replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
        voices.push({id: 'local:' + folder.name, name, detail: meta.description ?? 'Fine-tuned · runs on your device', engine: meta.engine,
          folder: folder.name, revision, downloadMB: Math.round(assets.reduce((sum, item) => sum + item.size, 0) / 1e6)});
      } catch (error) {
        // A folder can disappear between the directory listing and this scan.
        if(error.code === 'ENOENT' && error.path === path) continue;
        const reason = error.code === 'ENOENT' ? `Missing ${error.path.split(/[\\/]/).at(-1)}.` : error.message;
        issues.push({folder: folder.name, error: reason});
      }
    }
    // Configured voices retain their order; local packages have stable folder-based IDs, even with duplicate labels.
    return {version: 1, defaultVoice: voices.some(voice => voice.id === configuration.defaultVoice) ? configuration.defaultVoice : voices[0]?.id ?? null, voices, issues};
  };
}

export async function writeVoiceCatalog(catalog, directory = publicDirectory) {
  const path = join(directory, 'voices.json'), content = JSON.stringify(catalog, null, 2) + '\n';
  try { if (await readFile(path, 'utf8') === content) return false; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = path + '.tmp';
  await writeFile(temporary, content);
  await rename(temporary, path);
  return true;
}

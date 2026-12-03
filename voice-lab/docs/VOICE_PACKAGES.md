# Adding browser voices

Copy a complete compatible package into an immediate child directory of `voice-lab/public/`:

```text
public/my_voice/
  meta.json
  model.onnx
  style.bin
  lexicon.json
```

Run `npm run dev`. Its watcher scans every two seconds. The browser checks the catalog every five seconds while visible and idle, and when its window gains focus or the voice menu opens. Adding a package does not reload the page or interrupt an answer. Updated or removed selected packages take effect when the answer finishes. Other package changes keep the selected engine warm.

Folder names may contain letters, digits, hyphens and underscores, starting with a letter or digit. IDs come from folder names, so duplicate display names remain separate voices. Renaming the folder creates a new voice ID. Symbolic links are not supported.

## Package contract

The supported local engine is **KittenTTS 2 nano English**, including compatible FP32 and quantized exports. ONNX is a model container, not a universal TTS interface: graphs from other architectures need another engine adapter. Discovery validates the package files; ONNX Runtime validates the graph and performs a warm-up when selected.

`meta.json` contains:

```json
{
  "engine": "kitten-tts-2",
  "name": "my_voice",
  "displayName": "My Voice",
  "description": "My custom voice · runs on your device",
  "model": "model.onnx",
  "sampleRate": 24000,
  "styleRows": 510,
  "vocab": { "…": 0 }
}
```

The vocabulary above is a placeholder: **use the complete vocabulary from the training export**, not this example. `styleRows` must equal the actual number of style rows. `displayName` and `description` are optional. Without `displayName`, the name or folder name is formatted for the menu. Model filenames are plain filenames inside the package, not paths or URLs. The existing legacy packages can omit `engine`; a single ONNX filename in their `files` map can supply `model`.

- `style.bin`: little-endian float32 values with shape `[styleRows, 256]`, from this model's voice embedding pack.
- `lexicon.json`: an object containing Misaki `gold` and `silver` dictionaries and the matching `cmu` dictionary.
- ONNX inputs: `input_ids` int64 `[1, token_count]`, `style` float32 `[1, 256]`, `speed` float32 `[1]`.
- ONNX outputs: `waveform` float32 mono 24 kHz PCM, and `durations` int64 frame durations.
- Tokens: `[0] + phoneme IDs + [10] + [0]`; the style row is `min(token_count - 1, styleRows - 1)`.

The shared worker is `lib/onnx-voice.worker.ts`; English pronunciation is in `lib/kitten-g2p.ts`. Never create a worker named after a new voice. Engine constraints such as sample rate, token layout and style width are shared model-contract constants, not per-voice settings.

## Convert a training export

Use a Python environment with NumPy and Misaki installed:

```sh
python scripts/import-voice.py \
  --model /path/to/kitten-tts-2-export \
  --out public/my_voice \
  --name "My Voice"
```

The export must have `config.json`, `vocab.json`, the configured English ONNX model and voice NPZ, and its CMU pronunciation dictionary. The importer selects the first English voice in the export, writes its style pack and matching dictionaries, and writes metadata last. It does not train or convert an incompatible graph. `--onnx-name` can override the default `model.onnx`.

## Discovery, cache and deployment

`scripts/voice-catalog.mjs` scans packages and generates `public/voices.json`. Missing, malformed or incompatible packages are excluded with diagnostics in the terminal and voice menu. A bad folder does not hide valid voices. The generated catalog is ignored by Git; browser packages under `public/*/` (including their ONNX models) can be committed.

Content hashes of metadata, model, styles and dictionary determine the package revision. Replacing any of these changes browser cache keys even when an export's old `files` hashes were not updated. Development caches hashes for unchanged files so it does not reread every model every two seconds. Large models are downloaded only when selected.

`npm run dev` runs discovery continuously. `npm run build` and `npm run build:vercel` generate the catalog before bundling. Deploy the new build after adding, removing or updating packages on a hosted site: an already-deployed site cannot see folders copied onto your laptop. No server-side filesystem scan is required in production, which also supports the Cloudflare build.

Other commands:

```sh
npm run voices:scan    # Generate a catalog once
npm run voices:watch   # Watch when running a different development server
```

Built-in model entries and the default selection live in `voices.config.json`. Hosted Qwen entries are derived from their existing `lib/qwen-source.mjs` configuration and shown when their configuration endpoint enables them. Neither file needs editing when adding a local package. The UI routes by engine type and stable ID, never by voice name.

For the real import/inference test, start `npm run dev`, then run:

```sh
KURAL_TEST_DISCOVERY=1 PLAYWRIGHT_CHANNEL=chrome npx playwright test tests/browser/voice-import.spec.ts
```

The test creates and removes its own temporary package, checks live menu discovery without navigation, selects the shared worker, speaks a controlled assistant reply using the real ONNX graph, and checks the WAV samples and replay controls. Set `TEST_BASE_URL` if your server uses a different port.

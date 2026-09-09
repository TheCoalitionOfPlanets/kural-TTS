**KittenTTS — end-to-end repository analysis**

Reviewed on 8 September 2026. Repository: `D:\KittenTTS`. Commit: `be5758500b731b8fc674acc62ea480d3022b7ebe` (18 August 2026). Package release metadata: `0.8.1`.

**Assessment.** The core CPU speech-generation path works, including all eight voice aliases, sentence streaming, cached offline loading, and WAV output. The project is a useful developer-preview library, but its input handling, public API consistency, and automated verification need work before I would rely on it for arbitrary user documents or an unattended production service. The most consequential defects are reproducible: normalization can crash or change numeric meaning, a public export is broken, and the file API can change playback speed unintentionally.

This review covered all 18 tracked files: 11 Python files containing 1,901 lines, including 1,698 package lines. It combined code inspection, the existing test suite, additional behavioral probes, a wheel build, installation into a new virtual environment, and real CPU inference. Counts refer to the starting checkout. No implementation fixes were made.

**What this repository contains.** This is a Python inference library and examples. It has no application server, web interface, database, training pipeline, dataset preparation, or ONNX export pipeline. Model weights and voice embeddings are downloaded separately from Hugging Face. The upstream Mini model card acknowledges StyleTTS 2; the Python code here does not provide enough information to independently reproduce model training. [Upstream model card](https://huggingface.co/KittenML/kitten-tts-mini-0.8).

| Component | Responsibility | Assessment |
|---|---|---|
| [Package exports](D:/KittenTTS/kittentts/__init__.py:1) | Lightweight normalization imports and lazy inference imports | Useful dependency separation; legacy export is broken |
| [Model loader and public API](D:/KittenTTS/kittentts/get_model.py:8) | Resolve model names, download configuration/assets, expose generation methods | Small and readable; missing API forwarding and revision controls |
| [ONNX runtime](D:/KittenTTS/kittentts/onnx_model.py:43) | Load voices, select providers, phonemize, tokenize, synthesize, write audio | Working core; weak validation and hardcoded assumptions |
| [Text processing](D:/KittenTTS/kittentts/preprocess.py:1) | Number expansion, two normalization pipelines, spans, chunking | 1,384 lines; the main correctness and maintenance hotspot |
| [Tests](D:/KittenTTS/tests/test_text_normalization.py:7) | Six normalization/chunking test methods | Useful regression cases, narrow coverage |
| [Examples](D:/KittenTTS/example_streaming.py:1) | CPU, CUDA, and sentence-streaming usage | Simple demonstrations; playback is sequential |
| [Packaging](D:/KittenTTS/pyproject.toml:1) | Distribution metadata and dependencies | Builds and installs; duplicated metadata and unbounded dependencies |

**How synthesis works.** Construction fetches `config.json`, the ONNX model, and an NPZ voice archive, then creates an inference session. Both accepted configuration types, `ONNX1` and `ONNX2`, use the same runtime class. Native eSpeak is configured when that runtime module imports.

```mermaid
flowchart TD
    A[Text and voice selection] --> B{clean_text enabled?}
    B -->|Yes| C[Legacy TextPreprocessor]
    B -->|No| D[Sentence and word chunking]
    C --> D
    D --> E[eSpeak English phonemes]
    E --> F[Hardcoded phoneme-to-token mapping]
    G[Hugging Face config and voice embeddings] --> H[Voice alias, style vector and speed prior]
    F --> I[ONNX inference]
    H --> I
    I --> J[Remove final 5000 samples]
    J --> K[Yield each chunk or concatenate]
    K --> L[NumPy waveform or audio file]
```

For the tested Nano model, inputs are token IDs shaped `[1, sequence_length]`, a float style vector `[1, 256]`, and speed `[1]`. Its outputs are a one-dimensional waveform and a duration array; the wrapper uses the waveform. Each of eight voice tables has shape `[400, 256]`. Style selection uses input character length, capped to the voice table. Language is fixed to `en-us`; multilingual inference is not implemented.

Streaming yields one completed text chunk at a time. Text normalization and chunk-list creation happen before the first audio chunk. This supports incremental playback, but is not streaming synthesis inside a single sentence. The example waits for playback to finish before requesting the next chunk, which can introduce gaps between sentences.

**What was verified.** The clean installation used Windows, Python 3.12.9, and an Intel Core i5-1335U with 10 cores / 12 logical processors. The installed dependencies were `phonemizer 3.4.0`, `espeakng_loader 0.2.4`, `onnxruntime 1.29.0`, `numpy 2.5.3`, `soundfile 0.14.0`, and `huggingface_hub 1.30.0`.

| Check | Result |
|---|---|
| Existing tests | All six passed in the original environment and the clean environment |
| Wheel build | Passed; `kittentts-0.8.1-py3-none-any.whl`, 27,820 bytes |
| Fresh installation | Passed using the built wheel and its declared dependencies |
| Dependency consistency | `pip check`: no broken requirements |
| Installed-package import | Verified from the new environment's `site-packages`, outside the source root |
| Default Nano CPU model | Loaded and generated finite, nonempty audio for all eight voice aliases |
| Cached offline construction | Passed with `HF_HUB_OFFLINE=1` after assets were downloaded |
| Streaming | Two-sentence input yielded two chunks and 4.883 seconds of audio |
| File output | Valid mono WAV files at 24 kHz; incorrect duration at alternative rates confirmed |
| Explicit CUDA on CPU installation | Warning emitted; construction succeeded with `CPUExecutionProvider` |

The tested model was `KittenML/kitten-tts-nano-0.8`, revision `7a1db645b1f3ab9420761d87428e042b9cec3f26`. Downloaded assets comprised a 56.77 MB ONNX file, 3.28 MB voice archive, and configuration. The isolated Python environment occupied approximately 167 MB, excluding these assets. README model-size figures therefore should not be interpreted as total installation footprint.

For “Hello, this is a speech synthesis test.”, the clean-environment pass produced 3.04–5.19 seconds of audio in 0.98–1.37 seconds across the eight voices. The real-time factor was 0.26–0.33: approximately one second of computation per three to four seconds of generated audio in that pass. A separate clean-environment streaming check returned its first chunk in 0.195 seconds. Cached offline model loading took 3.07 seconds in the recorded pass.

These are local smoke-test measurements, not controlled performance benchmarks. The initial environment used `phonemizer-fork` and produced different timing results; the numbers above use the declared `phonemizer` dependency. No listening assessment, intelligibility benchmark, pronunciation score, concurrent-load test, or peak-memory profile was performed. CUDA/ROCm hardware execution, other operating systems/Python versions, and Mini/Micro/INT8 inference remain unverified.

**Priority findings.** “High” denotes a release-blocking correctness or API issue in the affected use case; it does not imply a critical security vulnerability. “Medium” denotes reliability, integration, privacy, or performance defects with narrower triggers. The following issues were reproduced unless explicitly described as an inspection finding.

**1. High — the exported legacy factory is not callable.** `from kittentts import get_model` returns the `kittentts.get_model` module, so calling `get_model()` raises `TypeError`. The lazy import creates a package attribute with the same name as the function being exported. This also occurs after importing `KittenTTS`. Preserve lazy loading using an explicit wrapper or a module name that cannot shadow the public function. [Evidence: package export logic](D:/KittenTTS/kittentts/__init__.py:17).

**2. High — valid normalization input can crash.** `normalize_text("GPT-3.")` and `normalize_text("Python-3.10.")` raise `ValueError` because the model-version regex includes the sentence's final period and `_version_to_words` tries to parse an empty component. Separately, `normalize_text("Hello , world")` fails because the generic number regex accepts a comma without any digits. Require digits in numeric matches and exclude terminal sentence punctuation from versions. [Version conversion](D:/KittenTTS/kittentts/preprocess.py:725), [number regex](D:/KittenTTS/kittentts/preprocess.py:158), [substitution rules](D:/KittenTTS/kittentts/preprocess.py:978).

**3. High — numeric normalization can silently change meaning.** `normalize_text("1000000000000000")` returns an empty string; `1000000000000001` becomes `one`. The conversion only iterates through scales up to trillion, discarding any remaining higher groups. Both normalization paths also render `$0.002 per token` as `zero dollars per token`, because the currency helper truncates to two decimal places. Both render `20th` and `30th` as `twentyth` and `thirtyth`. Add an explicit supported range or complete scale handling, preserve fractional currency values, and implement ordinal spelling rules. Silent content loss deserves priority over cosmetic cleanup. [Integer conversion](D:/KittenTTS/kittentts/preprocess.py:64), [currency](D:/KittenTTS/kittentts/preprocess.py:337), [ordinals](D:/KittenTTS/kittentts/preprocess.py:251).

**4. Medium — the documented file API and generation defaults disagree.** `model.generate_to_file(..., clean_text=False)` raises `TypeError`: the public wrapper omits that parameter even though the lower-level method and README include it. Public `generate` and `generate_stream` default to no cleaning, while file output always uses the lower-level cleaning default. The same source text can therefore be processed differently depending on how audio is requested. Forward `clean_text` explicitly and define a consistent policy across public entry points. [Public methods](D:/KittenTTS/kittentts/get_model.py:31), [file wrapper](D:/KittenTTS/kittentts/get_model.py:53), [runtime file method](D:/KittenTTS/kittentts/onnx_model.py:159).

**5. High for document narration — normalization and synthesis use different pipelines.** The new public `normalize_text` API preserves and spells URLs/emails. Actual synthesis with `clean_text=True` calls the older `TextPreprocessor`, which removes them by default. The input `Visit https://example.com or email hello@example.com.` becomes `visit or email .` before phonemization. Conversely, the old pipeline handles units, fractions, and scientific notation that the new one mangles: public normalization produces `fiveGB`, `one two`, and `onee-four` for `5GB`, `1/2`, and `1e-4`. The passing tests exercise the new pipeline, so they do not establish equivalent speech preprocessing. Consolidate the rule engine, with explicit options for preserving or removing content. [Runtime preprocessing](D:/KittenTTS/kittentts/onnx_model.py:81), [new pipeline](D:/KittenTTS/kittentts/preprocess.py:944), [legacy pipeline](D:/KittenTTS/kittentts/preprocess.py:1195).

**6. Medium — time replacement can join adjacent words.** `normalize_text("10:00 tomorrow")` returns `tentomorrow`. The time regex consumes trailing whitespace even when there is no AM/PM suffix, and the replacement does not restore it. Similar whitespace handling exists in the legacy time path. Restrict whitespace consumption to an actual suffix match. [New time regex](D:/KittenTTS/kittentts/preprocess.py:972), [legacy time regex](D:/KittenTTS/kittentts/preprocess.py:170).

**7. Medium — span metadata can reference incorrect positions.** For `"e\u0301 2"`, the number is at original index 3, but the reported original span is `[2, 3)`. NFC normalization happens before origin positions are initialized. For `"Hi@"`, the normalized text is `Hi`, but a normalized span ends at index 3, beyond its length of 2. Trailing trimming does not clamp span endpoints. Track mappings through Unicode normalization and every deletion, then validate bounds and source slices. This matters for text highlighting and alignment integrations. [Origin initialization](D:/KittenTTS/kittentts/preprocess.py:940), [trimming](D:/KittenTTS/kittentts/preprocess.py:995).

**8. Medium — changing sample rate changes playback speed and pitch.** A generated utterance contained 50,200 frames at both 24,000 and 48,000 Hz. Its duration changed from 2.092 seconds to 1.046 seconds. `sample_rate` is passed directly to `soundfile.write`; no resampling occurs. Either enforce the native 24 kHz rate or resample before writing. [File writing](D:/KittenTTS/kittentts/onnx_model.py:171).

**9. Medium — generation lacks a clear input contract.** Empty or whitespace-only text reaches `np.concatenate([])` and raises an implementation-level error; empty streaming instead yields no chunks. `_prepare_inputs` accepts zero, negative, NaN, and infinite speeds, passing invalid values toward the model. Invalid speeds were checked at input preparation only; they were deliberately not executed in ONNX. Validate text and finite positive speed before inference, including speed priors from model configuration. [Input preparation](D:/KittenTTS/kittentts/onnx_model.py:83), [generation](D:/KittenTTS/kittentts/onnx_model.py:120).

**10. Medium — chunking and trimming have unguarded boundaries.** `chunk_text("x" * 401)` returns a 402-character chunk despite the default limit of 400; long unbroken tokens bypass splitting, and appended punctuation can exceed the limit. There is also no final phoneme-token budget check. Every inference result loses its last 5,000 samples, about 208 ms at 24 kHz. A real `"."` input produced 4,800 samples and was trimmed to an empty array. Normal short sentences worked; truncation of ordinary spoken words was not established. Define model-aware input limits and an explicit policy for short/non-speech outputs, and validate trimming across model variants. [Chunking](D:/KittenTTS/kittentts/preprocess.py:813), [trimming](D:/KittenTTS/kittentts/onnx_model.py:154).

**11. Medium — GPU installation and selection are ambiguous.** Installing the package requires `onnxruntime`, while following the GPU requirements adds `onnxruntime-gpu`. ONNX Runtime recommends installing only one of these packages per environment. The loader also accepts an explicit CUDA request even when CUDA is unavailable: the clean CPU installation emitted a warning and ran on CPU. Provide a coherent CPU/GPU installation strategy, check provider availability, and expose the provider actually selected. CUDA compatibility and driver requirements need documented versions. [Package dependencies](D:/KittenTTS/pyproject.toml:24), [GPU requirements](D:/KittenTTS/requirements_gpu.txt:1), [provider selection](D:/KittenTTS/kittentts/onnx_model.py:53), [official ONNX installation guidance](https://onnxruntime.ai/docs/get-started/with-python.html).

**12. Medium — raw input text is printed by default.** Every public `generate` call prints the complete text to stdout. This can place document contents in terminal logs or service log collectors. The behavior was reproduced with a synthetic marker. Replace it with opt-in logging that omits input content by default. The inspected synthesis path performs local inference; this finding concerns logging, not a demonstrated transmission of text to an external service. [Print statement](D:/KittenTTS/kittentts/get_model.py:42).

**13. Medium — normalization does unnecessary quadratic work.** `normalize_text(..., return_spans=False)` still builds and updates all span metadata. Position remapping scans replacements for each existing span. For repeated `Fig. 2 ` input, doubling input from 7,000 to 14,000 to 28,000 characters increased median processing time from approximately 0.070 to 0.280 to 1.059 seconds. This supports the quadratic behavior visible in the code for replacement-heavy documents. Skip span bookkeeping when it is not requested and use ordered mapping structures for the span-enabled path. [Position mapping](D:/KittenTTS/kittentts/preprocess.py:868), [unconditional span path](D:/KittenTTS/kittentts/preprocess.py:928).

**14. Medium — model and dependency reproducibility is incomplete.** All three Hub downloads omit `revision`, so they resolve mutable `main` independently; the public constructor cannot request an immutable revision. This is an inspection finding, not an observed mismatched download. Accept a revision and resolve the configuration, model, and voices from one snapshot. Validate configuration keys, voice aliases, embedding dimensions, and numeric speed priors before use. Dependencies have no tested constraints or lock file. For releases, record a tested dependency set and model revisions rather than assuming all future versions remain compatible. [Loader](D:/KittenTTS/kittentts/get_model.py:81), [Hub revision semantics](https://huggingface.co/docs/huggingface_hub/en/guides/download).

**Maintenance and documentation.** The runtime reports `kittentts.__version__ == "0.1.0"`, while the installed distribution is `0.8.1`. Metadata is repeated across `pyproject.toml`, `setup.py`, and the package initializer. `setup.py` contains an MIT classifier, whereas `LICENSE`, `pyproject.toml`, and the wheel built during this review specify Apache 2.0; this is source-metadata drift, not a claim that the tested wheel declares MIT. The legacy factory defaults to model `0.1` while `KittenTTS` defaults to `0.8`. Voice names are hardcoded rather than derived from validated model metadata. Unknown token characters are silently discarded. [Version](D:/KittenTTS/kittentts/__init__.py:3), [setup metadata](D:/KittenTTS/setup.py:18), [legacy default](D:/KittenTTS/kittentts/get_model.py:114), [token handling](D:/KittenTTS/kittentts/onnx_model.py:33).

The README's API reference omits `backend` and `generate_stream`, and GPU setup assumes access to a repository requirements file after installing a wheel. There is no checked-in CI workflow, inference regression suite, packaging smoke test, performance threshold, changelog, or supported-platform test matrix. Python 3.8+ and Windows/macOS/Linux support are declarations; this review only demonstrated Python 3.12 on Windows.

**Security and operational scope.** No shell execution, `eval`, custom remote Python loading, or embedded credentials were found in the reviewed tracked application code. NPZ data is loaded through ordinary `np.load` without opting into pickle. These observations are not a dependency vulnerability certification: no CVE audit, malicious-model test, dependency-license audit, or training-data provenance review was performed. The practical boundaries for an embedding application are untrusted text, externally downloaded model artifacts, native runtime dependencies, logging, and resource limits. Thread safety and concurrent use of a shared phonemizer/model instance require validation before exposing it through a service.

**Recommended implementation order.**

1. Fix normalizer crashes and numeric content loss. Add regression cases for terminal version punctuation, standalone commas, large integers, fractional currency, ordinal tens, and time-followed-by-word inputs.
2. Repair `get_model`, expose `clean_text` consistently, and consolidate normalization behavior. Test the text actually passed to phonemization, including URLs, emails, dates, units, and scientific notation.
3. Define input/output contracts: empty text, speed validation, token limits, span bounds, short audio, native sample rate/resampling, and explicit backend selection. Remove unconditional input logging.
4. Add CI with isolated wheel-install tests and deterministic boundary tests. Add a separate integration job against pinned model assets for all supported variants and a platform/Python matrix matching advertised support.
5. Consolidate metadata, document CPU/GPU installation and streaming semantics, pin model revisions, publish tested dependency constraints, and benchmark long documents plus concurrent use.

The core design can be retained. The highest-value work is concentrated in preprocessing, API boundaries, and verification, rather than replacing the inference engine.

**Artifacts and reproduction.** Review output is in this report. Supporting local files include [clean installation results](D:/KittenTTS/.cache/repo-review/clean-install-results.json), [stream/file results](D:/KittenTTS/.cache/repo-review/clean-stream-results.json), [normalization reproductions](D:/KittenTTS/.cache/repo-review/normalization-results.json), and a [generated speech sample](D:/KittenTTS/.cache/repo-review/sample-clean-install.wav). Assets and the built wheel are under `.cache/repo-review`; the isolated environment is `.venv-review`. Those directories are ignored by the repository's existing rules. They were retained for reproducibility.

```powershell
cd D:\KittenTTS
.\.venv-review\Scripts\python.exe -m unittest discover -v
.\.venv-review\Scripts\python.exe -m pip check
.\.venv-review\Scripts\python.exe -c "from kittentts import get_model; print(type(get_model).__name__, callable(get_model))"
.\.venv-review\Scripts\python.exe -c "from kittentts import normalize_text; print(normalize_text('GPT-3.'))"
```

The first two commands should pass. The third reproduces the broken export; the fourth intentionally reproduces a normalization exception. Review tools did not edit tracked implementation files. A separate one-blank-line deletion appeared in `example_cuda.py` during the review and was left untouched.

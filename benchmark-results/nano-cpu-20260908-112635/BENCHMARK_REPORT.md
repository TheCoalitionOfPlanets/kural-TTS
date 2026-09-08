**KittenTTS Nano 0.8 CPU benchmark — 8 September 2026**

The unmodified `benchmark-kitten.py` completed all 60 scheduled trials successfully: six texts, five repetitions, full and streaming APIs, with two warm-ups per API. All 12 case/mode combinations have five results, and 12 representative WAV files were saved. The run used Jasper, speed 1.0, `clean_text=True`, and 24 kHz output.

**Environment.** Intel Core i5-1335U, 10 physical cores / 12 logical processors, 15.63 GiB RAM visible to the OS, Windows 11, Python 3.12.9, Balanced power scheme. The actual ONNX provider was CPUExecutionProvider. Package versions and thread settings are in [metadata.json](metadata.json). Source hashes were checked against the files actually imported from this checkout and matched the recorded metadata.

Model: `KittenML/kitten-tts-nano-0.8`; model revision: `7a1db645b1f3ab9420761d87428e042b9cec3f26`. KittenTTS source commit: `be5758500b731b8fc674acc62ea480d3022b7ebe`. Model asset hashes are in [run_config.json](run_config.json). The benchmark script hash was unchanged after execution.

**Measured results.** Times below are medians of five repetitions per cell. Audio duration is the median across the ten trials for each text. RTF means synthesis time divided by generated audio duration; smaller values are better.

| Text case | Audio duration | Full generation | Streaming first chunk | Streaming total | Full RTF | Stream RTF |
|---|---:|---:|---:|---:|---:|---:|
| Word: `Hello.` | 1.642 s | 562 ms | 592 ms | 592 ms | 0.342 | 0.361 |
| Short sentence | 3.367 s | 1,085 ms | 1,258 ms | 1,258 ms | 0.322 | 0.374 |
| Question | 2.867 s | 925 ms | 1,008 ms | 1,008 ms | 0.323 | 0.352 |
| Medium sentence | 6.467 s | 1,974 ms | 1,931 ms | 1,931 ms | 0.305 | 0.299 |
| Numbers/date/time | 8.783 s | 2,633 ms | 1,605 ms | 2,750 ms | 0.300 | 0.313 |
| Paragraph | 19.083 s | 6,041 ms | 1,393 ms | 6,105 ms | 0.317 | 0.320 |

Across all 30 trials per mode, full generation produced 211.04 seconds of audio in 66.11 seconds: aggregate RTF **0.313**, or **3.19 times real time**. Streaming produced 211.04 seconds in 69.16 seconds: aggregate RTF **0.328**, or **3.05 times real time**. These aggregate ratios are weighted by output duration; they are not averages of the six case medians.

For the five-chunk paragraph, the first streaming chunk arrived approximately **4.65 seconds earlier** than the complete full-mode output, comparing case medians. Total synthesis time was similar. Word, short, question, and medium cases each produced one streaming chunk, so they have no within-request streaming advantage. The numbers case produced two chunks.

| Additional metric | Measured value |
|---|---:|
| Imports in the fresh worker | 0.371 s |
| Offline cached model initialization | 1.156 s |
| First full request before warm-up | 531 ms for 5.433 s of output |
| Sampled peak worker RSS | 268.04 MiB |
| Worker RSS before model load | 70.40 MiB |
| Maximum simulated playback queue gap | 0 ms |
| Maximum absolute waveform amplitude | 1.082 |
| Largest fraction of samples outside [-1, 1] in any trial | 0.00322% |

**Interpretation and limits.** The model generated audio faster than playback throughout this workload. Streaming mainly reduced the wait for the beginning of multi-chunk text. First-chunk latency measures application availability, not audible onset, leading-silence duration, or device playback latency. The queue-gap result is a simulation from chunk-ready timestamps, not a physical playback test.

The script correctly excludes model downloads, WAV writes, and audio validation from synthesis timing; forces an offline CPU worker; randomizes trial order with a fixed seed; and reports medians plus explicitly exploratory p95 values. Five repetitions are enough for a local exploratory baseline, but not a reliable production-tail latency estimate. Trial times varied, and background load, thermal state, and battery behavior were not controlled. The unexpectedly fast first request uses different text and should not be compared directly with a warm case median.

Peak RSS is sampled every 20 ms over imports, initialization, warm-ups, trials, validation, and reporting. It includes Python and native libraries and may miss brief spikes. It is not model-file size or a measurement of GPU memory. Cached initialization is not a cold-boot test because the OS file cache was not flushed.

All scored outputs were finite and nonempty. A small number of samples exceeded the conventional unit-amplitude range; the benchmark retains floating-point WAVs. Naturalness, intelligibility, pronunciation accuracy, and listener preference were not assessed. The numbers/date/time workload passes through the repository's existing legacy text preprocessor and inherits its known normalization behavior. Timing success therefore does not establish correct reading of those inputs.

This result applies to **Nano 0.8, Jasper, this CPU, and these settings**. Mini, Micro, Nano INT8, other voices, GPUs, and concurrent requests were not benchmarked in this run. The script's docstring mentions `benchmark_kittentts.py`, but the actual file to run here is `benchmark-kitten.py`. No changes to the benchmark or library source were needed; `psutil 7.2.2` was installed in `.venv-review`.

**Reproduce the run.** Run from PowerShell. Omitting `--output` lets the script create a new timestamped directory, avoiding collisions with this result.

```powershell
cd D:\KittenTTS
.\.venv-review\Scripts\python.exe .\benchmark-kitten.py --model nano --voice Jasper --mode both --repeats 5 --warmups 2 --cache-dir .cache/repo-review/models
```

For a larger follow-up, use `--repeats 20` while keeping hardware, power settings, software, model assets, and workload comparable.

Raw artifacts: [summary.txt](summary.txt), [summary.json](summary.json), [trials.csv](trials.csv), [metadata.json](metadata.json), [memory.json](memory.json), and [streaming paragraph sample](audio/stream_06.wav).

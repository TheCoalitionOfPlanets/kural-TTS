#!/usr/bin/env python3
"""Repeatable KittenTTS CPU benchmark. Run this on the device being evaluated.

In a fresh Python virtual environment:
  python -m pip install "https://github.com/KittenML/KittenTTS/archive/be5758500b731b8fc674acc62ea480d3022b7ebe.zip" psutil
  python benchmark_kittentts.py

Default: Nano 0.8, Jasper, speed=1.0, clean_text=True, both full and streaming
APIs, two warm-ups per API and five repetitions of six texts. Downloads happen
before a fresh offline worker starts. No playback is performed. First-chunk
latency measures application availability, not audible onset, DAC/Bluetooth
latency, or time spent waiting for incremental input text. No naturalness score
is invented: listen to the saved WAVs. This is an exploratory benchmark, not a
statistical naturalness study. For comparable results keep the same script,
model hashes, software, voice, text, settings, power mode and background load.

Options: --model nano|micro|mini|nano-int8|HF_REPO --voice Jasper --repeats 5
         --warmups 2 --mode both|full|stream --cache-dir PATH --output NEW_DIR
         --texts PATH (JSON list of objects with unique 'id' and nonempty 'text')

Dependencies: KittenTTS from the pinned source above and psutil. The packaged
0.8.1 release predates the streaming/backend API required by this benchmark.
"""

import argparse
import csv
import hashlib
import importlib.metadata
import inspect
import io
import json
import math
import os
from pathlib import Path
import platform
import random
import statistics
import subprocess
import sys
import threading
import time
from contextlib import redirect_stdout
from datetime import datetime, timezone

SOURCE_COMMIT = "be5758500b731b8fc674acc62ea480d3022b7ebe"
SAMPLE_RATE = 24000
MODELS = {name: "KittenML/kitten-tts-" + name + "-0.8"
          for name in ("nano", "micro", "mini")}
MODELS["nano-int8"] = "KittenML/kitten-tts-nano-0.8-int8"
TEXTS = [
    {"id": "word", "text": "Hello."},
    {"id": "short", "text": "Your translated message is ready."},
    {"id": "question", "text": "Are you sure this is the right address?"},
    {"id": "medium", "text": "The next train arrives in ten minutes, so we still have enough time to buy our tickets."},
    {"id": "numbers", "text": "Dr. Rivera paid $12.50 at 3:05 p.m. on May 5, 2026."},
    {"id": "paragraph", "text": "When I arrived at the station, the platform was unusually quiet. I checked my ticket and looked at the clock. Had I missed the train? Then I heard an announcement: the departure had been delayed. I took a deep breath, called my friend, and told her I would be a little late."},
]


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2, ensure_ascii=False,
                                    allow_nan=False), encoding="utf-8")


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def percentile(values, fraction):
    values = sorted(values)
    position = (len(values) - 1) * fraction
    low = int(position)
    high = min(low + 1, len(values) - 1)
    return values[low] + (values[high] - values[low]) * (position - low)


class MemorySampler:
    """Sample worker-process RSS; excludes children, GPU memory and file cache."""
    def __init__(self, process):
        self.process = process
        self.stop_event = threading.Event()
        self.peak = process.memory_info().rss
        self.thread = threading.Thread(target=self.sample, daemon=True)

    def sample(self):
        while not self.stop_event.is_set():
            self.peak = max(self.peak, self.process.memory_info().rss)
            self.stop_event.wait(0.02)

    def start(self):
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        self.thread.join()
        self.peak = max(self.peak, self.process.memory_info().rss)


def measure(model, text, voice, mode):
    """Time public API calls; perform validation and file writes afterwards."""
    chunks, ready_times = [], []
    with redirect_stdout(io.StringIO()):
        start = time.perf_counter()
        if mode == "stream":
            for chunk in model.generate_stream(text, voice=voice, speed=1.0,
                                                clean_text=True):
                ready_times.append(time.perf_counter() - start)
                chunks.append(chunk)
        else:
            chunk = model.generate(text, voice=voice, speed=1.0, clean_text=True)
            ready_times.append(time.perf_counter() - start)
            chunks.append(chunk)
        elapsed = time.perf_counter() - start
    return chunks, ready_times, elapsed


def score(chunks, ready_times, elapsed, np):
    pieces = [np.asarray(chunk).squeeze() for chunk in chunks]
    if not pieces or any(piece.ndim != 1 or piece.size == 0 for piece in pieces):
        raise ValueError("Model returned empty or non-mono audio")
    audio = np.concatenate(pieces)
    if not np.isfinite(audio).all():
        raise ValueError("Model returned non-finite audio samples")
    durations = [piece.size / SAMPLE_RATE for piece in pieces]
    # Idealized queue simulation: consume at 24 kHz starting at first yield.
    # This does not measure physical playback or remove leading silence.
    end = ready_times[0] + durations[0]
    gap = 0.0
    for ready, duration in zip(ready_times[1:], durations[1:]):
        gap += max(0.0, ready - end)
        end = max(end, ready) + duration
    duration = sum(durations)
    row = {
        "first_chunk_ready_ms": ready_times[0] * 1000,
        "synthesis_ms": elapsed * 1000,
        "audio_seconds": duration,
        "rtf": elapsed / duration,
        "chunks": len(pieces),
        "ideal_queue_gap_ms": gap * 1000,
        "peak_absolute_amplitude": float(np.max(np.abs(audio))),
        "fraction_outside_unit_range": float(np.mean(np.abs(audio) > 1.0)),
    }
    return row, audio


def summarize(rows):
    summaries = []
    for mode, text_id in sorted({(row["mode"], row["text_id"]) for row in rows}):
        group = [row for row in rows if row["mode"] == mode and row["text_id"] == text_id]
        entry = {"mode": mode, "text_id": text_id, "trials": len(group)}
        for key in ("first_chunk_ready_ms", "synthesis_ms", "rtf", "ideal_queue_gap_ms"):
            values = [row[key] for row in group]
            entry[key + "_median"] = statistics.median(values)
            entry[key + "_p95_exploratory"] = percentile(values, 0.95)
        summaries.append(entry)
    return summaries


def run_worker(manifest_path):
    import psutil
    settings = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    output = Path(manifest_path).parent
    process = psutil.Process()
    memory = MemorySampler(process)
    memory.start()
    try:
        start = time.perf_counter()
        import numpy as np
        import soundfile as sf
        import onnxruntime as ort
        from kittentts import KittenTTS
        import_seconds = time.perf_counter() - start
        if "backend" not in inspect.signature(KittenTTS).parameters:
            raise RuntimeError("Install the pinned source version shown in this script; the release wheel lacks backend selection.")
        rss_before_load = process.memory_info().rss
        start = time.perf_counter()
        model = KittenTTS(settings["model"], cache_dir=settings["cache_dir"], backend="cpu")
        load_seconds = time.perf_counter() - start
        if model.model.session.get_providers() != ["CPUExecutionProvider"]:
            raise RuntimeError("Expected a CPU-only ONNX session")
        if "stream" in settings["modes"] and not hasattr(model, "generate_stream"):
            raise RuntimeError("This KittenTTS installation has no streaming API")
        if settings["voice"] not in model.available_voices:
            raise ValueError("Unknown voice; available: " + str(model.available_voices))

        cold_chunks, cold_times, cold_elapsed = measure(
            model, "Hello. This is the first request after loading the model.",
            settings["voice"], "full")
        cold, _ = score(cold_chunks, cold_times, cold_elapsed, np)
        del cold_chunks
        for mode in settings["modes"]:
            for _ in range(settings["warmups"]):
                measure(model, "The model is warming up. Please wait a moment.",
                        settings["voice"], mode)

        packages = {}
        for name in ("kittentts", "onnxruntime", "numpy", "soundfile", "psutil",
                     "phonemizer", "espeakng_loader", "huggingface_hub"):
            try:
                packages[name] = importlib.metadata.version(name)
            except importlib.metadata.PackageNotFoundError:
                packages[name] = "unknown"
        dist = importlib.metadata.distribution("kittentts")
        options = model.model.session.get_session_options()
        metadata = {
            "created_utc": datetime.now(timezone.utc).isoformat(),
            "platform": platform.platform(), "machine": platform.machine(),
            "cpu_description": platform.processor(), "python": platform.python_version(),
            "physical_cores": psutil.cpu_count(logical=False),
            "logical_cores": psutil.cpu_count(logical=True),
            "system_ram_gib": psutil.virtual_memory().total / 1024**3,
            "packages": packages,
            "kittentts_install_origin": json.loads(dist.read_text("direct_url.json") or "{}"),
            "kittentts_source_hashes": {
                path: sha256(dist.locate_file("kittentts/" + path))
                for path in ("get_model.py", "onnx_model.py", "preprocess.py")
            },
            "available_providers": ort.get_available_providers(),
            "actual_providers": model.model.session.get_providers(),
            "onnx_threads": {"intra_op": options.intra_op_num_threads,
                             "inter_op": options.inter_op_num_threads,
                             "execution_mode": str(options.execution_mode),
                             "graph_optimization": str(options.graph_optimization_level)},
            "import_seconds": import_seconds,
            "offline_cached_model_initialization_seconds": load_seconds,
            "rss_before_model_load_mib": rss_before_load / 1024**2,
            "first_full_request_before_warmup": cold,
            "settings": settings,
            "notes": [
                "First chunk ready is application-side latency, not audible onset.",
                "Full mode returns all audio at once; its first-chunk time is full-audio availability.",
                "Streaming input is supplied in full at request start.",
                "Ideal queue gaps are simulated from chunk timestamps, not measured playback gaps.",
                "Downloads, WAV writes and output validation are excluded from synthesis timing.",
                "Public API stdout is captured during timing; memory sampler runs every 20 ms.",
                "RSS includes the Python worker and libraries; GPU memory is not measured.",
                "No OS disk-cache flush: initialization is not a cold-boot measurement.",
                "Five trials give only a rough p95; use at least 20 for a larger follow-up.",
                "WAVs are the first scheduled trial per case/mode, with no quality selection.",
                "Voice naturalness needs listening tests; this script does not score it.",
            ],
        }
        write_json(output / "metadata.json", metadata)
        rows = []
        samples = output / "audio"
        samples.mkdir()
        saved = set()
        jobs = [(mode, index, repeat + 1) for repeat in range(settings["repeats"])
                for mode in settings["modes"] for index in range(len(settings["texts"]))]
        random.Random(42).shuffle(jobs)
        with open(output / "trials.csv", "w", newline="", encoding="utf-8") as handle:
            writer = None
            for number, (mode, index, repeat) in enumerate(jobs, 1):
                case = settings["texts"][index]
                chunks, ready_times, elapsed = measure(model, case["text"], settings["voice"], mode)
                metrics, audio = score(chunks, ready_times, elapsed, np)
                sample_key = (mode, index)
                sample_file = ""
                if sample_key not in saved:
                    sample_file = "audio/" + mode + "_" + str(index + 1).zfill(2) + ".wav"
                    sf.write(str(output / sample_file), audio, SAMPLE_RATE, subtype="FLOAT")
                    saved.add(sample_key)
                row = {"mode": mode, "text_id": case["id"], "repeat": repeat,
                       "order": number, "characters": len(case["text"]),
                       "text": case["text"], **metrics, "sample_file": sample_file}
                if writer is None:
                    writer = csv.DictWriter(handle, fieldnames=list(row))
                    writer.writeheader()
                writer.writerow(row)
                handle.flush()
                rows.append(row)
                print(f"[{number}/{len(jobs)}] {mode:6} {case['id']:12} first={metrics['first_chunk_ready_ms']:.0f} ms  synth={metrics['synthesis_ms']:.0f} ms  RTF={metrics['rtf']:.3f}", flush=True)
                del chunks, audio
        summaries = summarize(rows)
        write_json(output / "summary.json", summaries)
        lines = ["KITTENTTS CPU BASELINE", f"Model: {settings['model']}",
                 f"Voice: {settings['voice']} | speed=1.0 | clean_text=True",
                 f"Offline cached initialization: {load_seconds:.3f} s", "",
                 "Median values; first = first application audio chunk, not speaker onset.",
                 "RTF = synthesis seconds / generated audio seconds. Lower is better.", ""]
        for result in summaries:
            lines.append(f"{result['mode']:6} {result['text_id']:12} first={result['first_chunk_ready_ms_median']:.0f} ms | synth={result['synthesis_ms_median']:.0f} ms | RTF={result['rtf_median']:.3f}")
        (output / "summary.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        print("\n" + "\n".join(lines), flush=True)
    finally:
        memory.stop()
        write_json(output / "memory.json", {
            "sampled_peak_worker_rss_mib": memory.peak / 1024**2,
            "sampling_interval_ms": 20,
            "scope": "worker imports, model initialization, warmup, trials and reporting; excludes downloads and GPU memory",
        })


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default="nano")
    parser.add_argument("--voice", default="Jasper")
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--warmups", type=int, default=2)
    parser.add_argument("--mode", choices=["both", "full", "stream"], default="both")
    parser.add_argument("--cache-dir")
    parser.add_argument("--output")
    parser.add_argument("--texts")
    parser.add_argument("--worker", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        run_worker(args.worker)
        return
    if args.repeats < 1 or args.warmups < 1:
        parser.error("Use at least one repetition and one warm-up")
    texts = json.loads(Path(args.texts).read_text(encoding="utf-8")) if args.texts else TEXTS
    if not isinstance(texts, list) or not texts or any(
            not isinstance(case, dict) or not isinstance(case.get("id"), str) or not case["id"]
            or not isinstance(case.get("text"), str) or not case["text"].strip() for case in texts):
        parser.error("Texts must be a nonempty JSON list with string id and text fields")
    if len({case["id"] for case in texts}) != len(texts):
        parser.error("Text IDs must be unique")
    # Validate installation before doing downloads.
    for package in ("kittentts", "psutil", "huggingface_hub"):
        try:
            importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            parser.error("Missing " + package + ". Run the installation command in --help.")
    from huggingface_hub import hf_hub_download
    model_id = MODELS.get(args.model, args.model)
    if "/" not in model_id:
        parser.error("Use a model alias or a Hugging Face owner/repository ID")
    output = Path(args.output or ("kitten_benchmark_" + datetime.now().strftime("%Y%m%d_%H%M%S_%f"))).resolve()
    output.mkdir(parents=True, exist_ok=False)
    cache_dir = str(Path(args.cache_dir).resolve()) if args.cache_dir else None
    print("Preparing model files outside the timed worker...", flush=True)
    config_path = hf_hub_download(repo_id=model_id, filename="config.json", cache_dir=cache_dir)
    config = json.loads(Path(config_path).read_text(encoding="utf-8"))
    revision = Path(config_path).parent.name
    if len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise RuntimeError("Cannot identify the model snapshot revision")
    assets = {"config.json": {"sha256": sha256(config_path)}}
    for name in (config["model_file"], config["voices"]):
        path = hf_hub_download(repo_id=model_id, filename=name, revision=revision, cache_dir=cache_dir)
        assets[name] = {"sha256": sha256(path), "bytes": Path(path).stat().st_size}
    settings = {"model": model_id, "model_revision": revision, "model_assets": assets,
                "voice": args.voice, "speed": 1.0, "clean_text": True,
                "modes": ["full", "stream"] if args.mode == "both" else [args.mode],
                "repeats": args.repeats, "warmups": args.warmups, "texts": texts,
                "cache_dir": cache_dir, "sample_rate": SAMPLE_RATE,
                "recommended_source_commit": SOURCE_COMMIT, "benchmark_sha256": sha256(__file__),
                "job_shuffle_seed": 42}
    manifest = output / "run_config.json"
    write_json(manifest, settings)
    environment = dict(os.environ, HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    print("Starting a fresh offline CPU worker. No audio playback is included.", flush=True)
    result = subprocess.run([sys.executable, str(Path(__file__).resolve()), "--worker", str(manifest)], env=environment)
    if result.returncode:
        raise RuntimeError(f"Benchmark worker failed. Partial files: {output}")
    print(f"\nSaved results: {output}\nShare summary.txt, metadata.json and memory.json; keep the WAVs for listening comparisons.")


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        print("\nBenchmark stopped: " + str(error), file=sys.stderr)
        sys.exit(1)

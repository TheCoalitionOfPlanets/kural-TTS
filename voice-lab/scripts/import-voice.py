"""Copy a fine-tuned KittenTTS 2 nano voice into public/<folder>/ so the browser can run it.

    python scripts/import-voice.py --model /path/to/export --out public/my-voice --name "My Voice"

The shared KittenTTS 2 worker uses misaki's lexicon, CMUdict and espeak. This script packages
those dictionaries alongside an ONNX graph and its style pack. Development discovers the folder
automatically; production builds include it in the generated voice catalog.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.resources
import json
import re
import shutil
from pathlib import Path

import numpy as np

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--model", required=True, help="KittenTTS 2 training export directory")
    p.add_argument("--out", required=True, help="destination, such as public/my-voice")
    p.add_argument("--name", help="display name in the voice menu")
    p.add_argument("--onnx-name", default="model.onnx", help="file name of the ONNX graph inside --out")
    args = p.parse_args()
    src, out = Path(args.model), Path(args.out)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", out.name):
        p.error("The voice folder must use letters, digits, hyphens or underscores.")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.onnx", args.onnx_name):
        p.error("--onnx-name must be a plain .onnx filename.")
    config = json.loads((src / "config.json").read_text(encoding="utf-8"))
    lang = config["languages"]["en"]
    model = next(iter(config["models"].values()))
    out.mkdir(parents=True, exist_ok=True)

    shutil.copyfile(src / lang["model_file"], out / args.onnx_name)
    vocab = json.loads((src / "vocab.json").read_text(encoding="utf-8"))
    with np.load(src / lang["voices"]) as z:
        key = config["voices"]["en"][0]["key"]
        pack = z[key].astype("<f4")
    assert pack.ndim == 2 and pack.shape[1] == 256, pack.shape
    (out / "style.bin").write_bytes(pack.tobytes())

    from misaki import data
    lexicon = {}
    for name in ("gold", "silver"):
        with importlib.resources.open_text(data, f"us_{name}.json", encoding="utf-8") as f:
            lexicon[name] = json.load(f)
    lexicon["cmu"] = json.loads((src / config.get("g2p_dir", "g2p") / "cmu_misaki_us.json").read_text(encoding="utf-8"))
    (out / "lexicon.json").write_text(json.dumps(lexicon, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    files = {name: hashlib.sha256((out / name).read_bytes()).hexdigest()[:16] for name in (args.onnx_name, "style.bin", "lexicon.json")}
    meta = {"engine": "kitten-tts-2", "model": args.onnx_name,
            "name": config["voices"]["en"][0]["name"], "step": model.get("source", {}).get("step"),
            "sampleRate": config.get("sample_rate", 24000), "styleRows": int(pack.shape[0]),
            "vocab": vocab, "files": files}
    if args.name:
        meta["displayName"] = args.name
    meta["downloadMB"] = round(sum((out / n).stat().st_size for n in files) / 1e6)
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    sizes = {f.name: f"{f.stat().st_size / 1e6:.1f} MB" for f in sorted(out.iterdir())}
    print(f"Imported {meta['name']} step {meta['step']} into {out}: {sizes}")


if __name__ == "__main__":
    main()

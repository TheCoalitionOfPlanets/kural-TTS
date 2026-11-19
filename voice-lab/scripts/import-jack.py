"""Copy a fine-tuned KittenTTS 2 nano voice into public/<folder>/ so the browser can run it.

    ..\\..\\jack-tts\\.venv\\Scripts\\python.exe scripts\\import-jack.py --model ..\\..\\jack-tts\\exports\\jack-nano
    ..\\..\\TTS-Training\\.venv\\Scripts\\python.exe scripts\\import-jack.py --model <export>\\model-fp32 --out public\\female-student --onnx-name female-student.onnx

Jack is a KittenTTS 2 nano model. Its English front end is misaki's lexicon, then CMUdict, then (for words
neither knows) espeak in training. The browser engine (lib/jack-engine.ts) reproduces that path, so this script
ships the same lexicons next to the int8 ONNX graph and the voice's style pack. Run it again after re-exporting
Jack; the outputs are static files that `npm run dev` serves as-is.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.resources
import json
import shutil
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--model", default=str(ROOT.parents[1] / "jack-tts" / "exports" / "jack-nano"))
    p.add_argument("--out", default=str(ROOT / "public" / "jack"))
    p.add_argument("--onnx-name", default="jack.onnx", help="file name of the ONNX graph inside --out")
    args = p.parse_args()
    src, out = Path(args.model), Path(args.out)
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
    meta = {"name": config["voices"]["en"][0]["name"], "step": model.get("source", {}).get("step"),
            "sampleRate": config.get("sample_rate", 24000), "styleRows": int(pack.shape[0]),
            "vocab": vocab, "files": files}
    if args.onnx_name != "jack.onnx":
        meta["model"] = args.onnx_name
    meta["downloadMB"] = round(sum((out / n).stat().st_size for n in files) / 1e6)
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    sizes = {f.name: f"{f.stat().st_size / 1e6:.1f} MB" for f in sorted(out.iterdir())}
    print(f"Imported {meta['name']} step {meta['step']} into {out}: {sizes}")


if __name__ == "__main__":
    main()

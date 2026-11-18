"""Export verified Madhan-6 weights without publishing the original recording.

Use the pinned F5 checkout on PYTHONPATH; see docs/MADHAN.md for setup.
"""
import argparse
import gc
import hashlib
import json
import shutil
from pathlib import Path

SOURCE_SHA = "0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf"
SOURCE_COMMIT = "600e5fdfbf319f84735557aca80a7aaf60d487e6"
PUBLIC_FILES = {"diffusion.onnx", "vocoder.onnx", "conditioning.json", "manifest.json"}


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def verify_files(root, hashes):
    root = root.resolve()
    for name, expected in hashes.items():
        path = (root / name).resolve()
        if not path.is_relative_to(root) or not path.is_file() or digest(path) != expected:
            raise ValueError("Missing, unsafe or changed artifact: " + name)


def public_files(root):
    files = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}
    if files != PUBLIC_FILES:
        raise ValueError("Unsafe or incomplete public export: " + ", ".join(sorted(files ^ PUBLIC_FILES)))
    return sorted(files)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")


def convert_fp16(source, out):
    import numpy as np
    import onnx
    import onnxruntime as ort
    from onnxconverter_common import float16

    public_files(source)
    manifest = json.loads((source / "manifest.json").read_text())
    if manifest["sourceSha256"] != SOURCE_SHA or manifest["precision"] != "float32":
        raise ValueError("Expected the verified FP32 Madhan-6 export.")
    verify_files(source, {name: entry["sha256"] for name, entry in manifest["files"].items()})
    out.mkdir(parents=True, exist_ok=False)
    model = float16.convert_float_to_float16(onnx.load(source / "diffusion.onnx"), keep_io_types=True)
    types = {v.name: v.type.tensor_type.elem_type for v in [*model.graph.value_info, *model.graph.output]}
    # onnxconverter-common 1.16 leaves existing Cast attributes at FLOAT after changing their output types.
    for node in model.graph.node:
        if node.op_type == "Cast" and types.get(node.output[0]) == onnx.TensorProto.FLOAT16:
            for attr in node.attribute:
                if attr.name == "to" and attr.i == onnx.TensorProto.FLOAT:
                    attr.i = onnx.TensorProto.FLOAT16
    onnx.save(model, out / "diffusion.onnx")
    del model
    gc.collect()
    for name in ("conditioning.json", "vocoder.onnx"):
        shutil.copy2(source / name, out / name)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    original = ort.InferenceSession(str(source / "diffusion.onnx"), options, providers=["CPUExecutionProvider"])
    converted = ort.InferenceSession(str(out / "diffusion.onnx"), options, providers=["CPUExecutionProvider"])
    comparisons = []
    for frames in (128, 173):
        rng = np.random.default_rng(frames)
        feeds = {"x": rng.standard_normal((1, frames, 100)).astype("float32"),
                 "cond": rng.standard_normal((1, frames, 100)).astype("float32"),
                 "text": np.full((1, frames), -1, dtype="int64"), "time": np.array([0.4], dtype="float32")}
        feeds["text"][0, :8] = np.arange(8)
        a, b = original.run(None, feeds)[0], converted.run(None, feeds)[0]
        cosine = float(np.vdot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))
        if not np.isfinite(b).all() or cosine <= 0.9999:
            raise ValueError("FP16 export diverged from the FP32 reference.")
        comparisons.append({"frames": frames, "max_abs_error": float(np.max(np.abs(a - b))), "cosine": cosine})
    manifest["precision"] = "float16"
    manifest["validation"]["fp16VsFp32"] = comparisons
    manifest["files"] = {name: {"sha256": digest(out / name), "bytes": (out / name).stat().st_size} for name in manifest["files"]}
    write_json(out / "manifest.json", manifest)
    public_files(out)
    print("FP16 conversion verified:", json.dumps(comparisons), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--bundle", type=Path)
    source.add_argument("--fp16-from", type=Path, help="Convert a verified FP32 browser export; keep Vocos FP32.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.fp16_from:
        convert_fp16(args.fp16_from.resolve(), args.output.resolve())
        return
    bundle, out = args.bundle.resolve(), args.output.resolve()
    meta = json.loads((bundle / "model.json").read_text(encoding="utf-8-sig"))
    if (meta["name"], meta["training_updates"], meta["source_commit"], meta["files_sha256"][meta["checkpoint"]]) != (
        "madhan-6", 5000, SOURCE_COMMIT, SOURCE_SHA
    ):
        raise ValueError("This exporter accepts only the selected raw Madhan-6 checkpoint.")
    verify_files(bundle, meta["files_sha256"])
    out.mkdir(parents=True, exist_ok=False)

    import numpy as np
    import onnxruntime as ort
    import soundfile as sf
    import torch
    from f5_tts.model import DiT
    from f5_tts.model.modules import MelSpec
    from safetensors.torch import load_file
    from vocos import Vocos

    torch.set_num_threads(4)
    torch.manual_seed(42)
    vocab = {char: i for i, char in enumerate((bundle / "vocab.txt").read_text().splitlines())}
    model = DiT(dim=1024, depth=22, heads=16, ff_mult=2, text_dim=512, conv_layers=4,
                text_num_embeds=len(vocab), mel_dim=100).eval()
    state = load_file(str(bundle / meta["checkpoint"]))
    model.load_state_dict({k.removeprefix("transformer."): v for k, v in state.items() if k.startswith("transformer.")}, strict=True)
    del state
    gc.collect()
    print("Loaded verified raw Madhan-6 transformer", flush=True)

    class ExportText(torch.nn.Module):
        """Tokens arrive padded to the audio length, avoiding Python int(shape)."""
        def __init__(self, source):
            super().__init__()
            self.source = source

        def forward(self, text, seq_len, drop_text=False):
            ids = text + 1
            mask = ids == 0
            if drop_text:
                ids = torch.zeros_like(ids)
            embedded = self.source.text_embed(ids)
            embedded = embedded + self.source.freqs_cis[:text.shape[1]].unsqueeze(0)
            embedded = embedded.masked_fill(mask.unsqueeze(-1), 0)
            for block in self.source.text_blocks:
                embedded = block(embedded)
                embedded = embedded.masked_fill(mask.unsqueeze(-1), 0)
            return embedded

    class DiffusionStep(torch.nn.Module):
        def __init__(self, transformer):
            super().__init__()
            self.transformer = transformer

        def forward(self, x, cond, text, time):
            predicted = self.transformer(x, cond, text, time, cfg_infer=True, cache=False)
            # Slice explicitly: some WebGPU runtimes mishandle exported Split chains.
            return predicted[:1] + (predicted[:1] - predicted[1:2]) * 2.0

    step = DiffusionStep(model).eval()
    x, cond = torch.randn(1, 128, 100), torch.randn(1, 128, 100)
    text = torch.full((1, 128), -1, dtype=torch.int64)
    text[0, :8] = torch.tensor([vocab[c] for c in "Testing."])
    time = torch.tensor([0.4])
    with torch.inference_mode():
        original = step(x, cond, text, time).numpy()
        model.text_embed = ExportText(model.text_embed)
        rewritten = step(x, cond, text, time).numpy()
    np.testing.assert_allclose(rewritten, original, rtol=1e-5, atol=1e-5)
    print("Dynamic text embedding matches the native transformer", flush=True)
    torch.onnx.export(step, (x, cond, text, time), str(out / "diffusion.onnx"),
                      input_names=["x", "cond", "text", "time"], output_names=["velocity"],
                      dynamic_axes={"x": {1: "frames"}, "cond": {1: "frames"}, "text": {1: "frames"}, "velocity": {1: "frames"}},
                      opset_version=18, dynamo=False, external_data=False)
    print("Exported diffusion graph", flush=True)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    session = ort.InferenceSession(str(out / "diffusion.onnx"), options, providers=["CPUExecutionProvider"])
    errors = []
    for frames in (128, 173):
        feeds = {"x": np.random.default_rng(frames).standard_normal((1, frames, 100)).astype("float32"),
                 "cond": np.zeros((1, frames, 100), dtype="float32"),
                 "text": np.full((1, frames), -1, dtype="int64"), "time": np.array([0.4], dtype="float32")}
        feeds["text"][0, :8] = [vocab[c] for c in "Testing."]
        with torch.inference_mode():
            native = step(*(torch.from_numpy(feeds[k]) for k in ("x", "cond", "text", "time"))).numpy()
        actual = session.run(None, feeds)[0]
        np.testing.assert_allclose(actual, native, rtol=0.005, atol=0.002)
        errors.append({"frames": frames, "max_abs_error": float(np.max(np.abs(actual - native)))})
    del session, step, model
    gc.collect()

    vocoder = Vocos.from_hparams(str(bundle / "vocoder/config.yaml"))
    vocoder.load_state_dict(torch.load(bundle / "vocoder/pytorch_model.bin", map_location="cpu", weights_only=True))
    vocoder.eval()

    class SpectralDecoder(torch.nn.Module):
        """Return real spectra; the browser performs the exact center-mode ISTFT."""
        def __init__(self, source):
            super().__init__()
            self.backbone, self.head = source.backbone, source.head

        def forward(self, mel):
            features = self.backbone(mel)
            values = self.head.out(features).transpose(1, 2)
            magnitude = torch.exp(values[:, :513]).clamp(max=1e2)
            phase = values[:, 513:]
            return torch.cat((magnitude * torch.cos(phase), magnitude * torch.sin(phase)), dim=1)

    decoder = SpectralDecoder(vocoder).eval()
    mel = torch.randn(1, 100, 64)
    torch.onnx.export(decoder, (mel,), str(out / "vocoder.onnx"), input_names=["mel"], output_names=["spectrum"],
                      dynamic_axes={"mel": {2: "frames"}, "spectrum": {2: "frames"}},
                      opset_version=18, dynamo=False, external_data=False)
    session = ort.InferenceSession(str(out / "vocoder.onnx"), options, providers=["CPUExecutionProvider"])
    with torch.inference_mode():
        spectrum = session.run(None, {"mel": mel.numpy()})[0]
        restored = torch.istft(torch.complex(torch.from_numpy(spectrum[:, :513]), torch.from_numpy(spectrum[:, 513:])),
                              n_fft=1024, hop_length=256, window=torch.hann_window(1024))
        native_wave = vocoder.decode(mel)
        np.testing.assert_allclose(restored.numpy(), native_wave.numpy(), rtol=0.005, atol=0.0001)
    decoder_error = float(torch.max(torch.abs(restored - native_wave)))
    wave, rate = sf.read(bundle / "reference.wav", dtype="float32")
    if rate != 24000 or wave.ndim != 1:
        raise ValueError("Expected the original mono 24 kHz reference.")
    rms = float(np.sqrt(np.mean(wave.astype("float64") ** 2)))
    with torch.inference_mode():
        reference = MelSpec()(torch.from_numpy(wave)[None] * max(1.0, 0.1 / rms)).transpose(1, 2).numpy()[0]
    write_json(out / "conditioning.json", {"mel": reference.tolist(), "audioFrames": len(wave) // 256,
               # The approved helper and infer_batch_process each append one space.
               "rmsScale": min(1.0, rms / 0.1), "text": (bundle / "reference.txt").read_text().strip() + "  ", "vocab": vocab})
    write_json(out / "manifest.json", {"name": "madhan-6", "architecture": "F5TTS_v1_Base", "sourceSha256": SOURCE_SHA,
               "sourceCommit": SOURCE_COMMIT, "sampleRate": 24000, "steps": 32, "cfgStrength": 2,
               "maxFrames": 2048, "precision": "float32", "nFft": 1024, "hopLength": 256,
               "validation": {"diffusion": errors, "decoderMaxAbsError": decoder_error},
               "files": {p.name: {"sha256": digest(p), "bytes": p.stat().st_size} for p in sorted(out.iterdir())}})
    public_files(out)
    print("Verified export:", json.dumps({"diffusion": errors, "decoderMaxAbsError": decoder_error}), flush=True)


if __name__ == "__main__":
    main()

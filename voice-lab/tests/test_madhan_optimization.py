"""Real ONNX parity checks for once-per-phrase computation extraction."""
import importlib.util
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
import onnxruntime as ort

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/optimize-madhan.py"


class InvariantExtractionTests(unittest.TestCase):
    def test_frozen_graph_comparison_excludes_step_index_from_original_feeds(self):
        with tempfile.TemporaryDirectory() as folder:
            source, output = Path(folder) / "source", Path(folder) / "candidate"
            source.mkdir()
            value = lambda name: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, "frames", 100])
            graph = helper.make_graph([
                helper.make_node("Identity", ["cond"], ["encoded"]),
                helper.make_node("Mul", ["time", "time_weight"], ["modulation"]),
                helper.make_node("Add", ["x", "encoded"], ["mixed"]),
                helper.make_node("Add", ["mixed", "modulation"], ["velocity"]),
            ], "cli_fixture", [value("x"), value("cond"), helper.make_tensor_value_info("text", TensorProto.INT64, [1, "frames"]), helper.make_tensor_value_info("time", TensorProto.FLOAT, [1])],
               [value("velocity")], [numpy_helper.from_array(np.array(4, dtype=np.float32), "time_weight")])
            model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
            onnx.save(model, source / "diffusion.onnx")
            (source / "vocoder.onnx").write_bytes(b"copied decoder")
            (source / "conditioning.json").write_text("{}")
            names = ("diffusion.onnx", "vocoder.onnx", "conditioning.json")
            (source / "manifest.json").write_text(json.dumps({
                "sourceSha256": "0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf",
                "steps": 32, "cfgStrength": 2, "precision": "float32", "validation": {},
                "files": {name: {"sha256": hashlib.sha256((source / name).read_bytes()).hexdigest(), "bytes": (source / name).stat().st_size} for name in names},
            }))
            spec = importlib.util.spec_from_file_location("madhan_optimization", SCRIPT)
            optimizer = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(optimizer)
            self.assertTrue(hasattr(optimizer, "compare_graphs"), "Graph comparison helper is missing.")
            times = np.array([0.0] * 32, dtype=np.float32)
            times[17], times[31] = .25, .75
            frozen, _ = optimizer.freeze_schedule(model, times)
            encoder, step, cached = optimizer.split_invariants(frozen)
            output.mkdir()
            onnx.save(encoder, output / "encoder.onnx")
            onnx.save(step, output / "diffusion.onnx")
            checks = optimizer.compare_graphs(source, output, cached, times)
            self.assertEqual(len(checks), 6)
            self.assertTrue(all(check["maxAbsError"] < 1e-5 for check in checks))

    def test_fp16_and_self_declared_export_hashes_cannot_create_candidates(self):
        for precision in ("float16", "float32"):
            with self.subTest(precision=precision), tempfile.TemporaryDirectory() as folder:
                source, output = Path(folder) / "source", Path(folder) / "candidate"
                source.mkdir()
                files = {}
                for name in ("diffusion.onnx", "vocoder.onnx", "conditioning.json"):
                    (source / name).write_bytes(b"untrusted")
                    files[name] = {"sha256": hashlib.sha256(b"untrusted").hexdigest(), "bytes": 9}
                (source / "manifest.json").write_text(json.dumps({
                    "sourceSha256": "0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf",
                    "precision": precision, "steps": 32, "cfgStrength": 2, "files": files,
                }))
                result = subprocess.run([sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output)], capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists(), "Untrusted or reduced-precision exports must be rejected before writing.")

    def test_frozen_schedule_preserves_each_timestep_without_time_weights(self):
        spec = importlib.util.spec_from_file_location("madhan_optimization", SCRIPT)
        optimizer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(optimizer)
        self.assertTrue(hasattr(optimizer, "freeze_schedule"), "Schedule specialization is missing.")
        value = lambda name: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, "frames", 2])
        model = helper.make_model(helper.make_graph([
            helper.make_node("Mul", ["time", "time_weight"], ["modulation"]),
            helper.make_node("Add", ["x", "modulation"], ["velocity"]),
        ], "time_fixture", [value("x"), helper.make_tensor_value_info("time", TensorProto.FLOAT, [1])],
           [value("velocity")], [numpy_helper.from_array(np.array(4, dtype=np.float32), "time_weight")]),
           opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
        before = model.SerializeToString()
        frozen, _ = optimizer.freeze_schedule(model, np.array([0, .25, .75], dtype=np.float32))
        self.assertEqual(model.SerializeToString(), before, "Source graph was modified.")
        self.assertNotIn("time_weight", {v.name for v in frozen.graph.initializer})
        session = ort.InferenceSession(frozen.SerializeToString(), providers=["CPUExecutionProvider"])
        for frames in (2, 5):
            for index, expected in enumerate((2, 3, 5)):
                actual = session.run(None, {"x": np.full((1, frames, 2), 2, dtype=np.float32), "step_index": np.array(index, dtype=np.int64)})[0]
                np.testing.assert_array_equal(actual, np.full((1, frames, 2), expected, dtype=np.float32))

    def test_source_with_unlisted_model_hash_is_rejected_before_writing(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source, output = root / "source", root / "candidate"
            source.mkdir()
            for name in ("diffusion.onnx", "conditioning.json", "vocoder.onnx"):
                (source / name).write_bytes(b"unverified")
            (source / "manifest.json").write_text(json.dumps({
                "sourceSha256": "0e1743609c774bb765b9a527bbdba78605d6a95ffe6e487b46b99b327035bacf",
                "steps": 32, "cfgStrength": 2, "precision": "float32", "files": {},
            }))
            result = subprocess.run([sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(output.exists(), "Unverified source must not create a candidate.")
            self.assertEqual((source / "diffusion.onnx").read_bytes(), b"unverified")

    def test_cached_graph_matches_original_across_samples_and_timesteps(self):
        self.assertTrue(SCRIPT.is_file(), "Optimizer script is missing.")
        spec = importlib.util.spec_from_file_location("madhan_optimization", SCRIPT)
        optimizer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(optimizer)
        value = lambda name: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, "frames", 2])
        graph = helper.make_graph([
            helper.make_node("MatMul", ["cond", "weight"], ["encoded"]),
            helper.make_node("MatMul", ["x", "weight"], ["scaled"]),
            helper.make_node("Add", ["scaled", "encoded"], ["mixed"]),
            helper.make_node("Add", ["mixed", "time"], ["velocity"]),
        ], "fixture", [value("x"), value("cond"), helper.make_tensor_value_info("time", TensorProto.FLOAT, [1])],
           [value("velocity")], [numpy_helper.from_array(np.array([[2, 0], [0, 3]], dtype=np.float32), "weight")])
        model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
        encoder, step, names = optimizer.split_invariants(model)
        self.assertEqual(names, ["encoded"])
        session = lambda m: ort.InferenceSession(m.SerializeToString(), providers=["CPUExecutionProvider"])
        original, encode, predict = map(session, [model, encoder, step])
        for frames in (2, 5):
            cond = np.arange(frames * 2, dtype=np.float32).reshape(1, frames, 2)
            cached = dict(zip(names, encode.run(None, {"cond": cond})))
            for tick in (0.0, 0.5, 1.0):
                x = np.full_like(cond, tick + 1)
                time = np.array([tick], dtype=np.float32)
                expected = original.run(None, {"x": x, "cond": cond, "time": time})[0]
                actual = predict.run(None, {"x": x, "time": time, **cached})[0]
                np.testing.assert_array_equal(actual, expected)


if __name__ == "__main__":
    unittest.main()

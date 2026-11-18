"""Checks for export integrity and accidental publication of original voice files."""
import hashlib
import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/export-madhan.py"
spec = importlib.util.spec_from_file_location("madhan_export", SCRIPT)
exporter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exporter)


class ExportIntegrityTests(unittest.TestCase):
    def test_changed_artifact_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "weights").write_bytes(b"original")
            hashes = {"weights": hashlib.sha256(b"original").hexdigest()}
            exporter.verify_files(root, hashes)
            (root / "weights").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "weights"):
                exporter.verify_files(root, hashes)

    def test_manifest_paths_cannot_escape_bundle(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(ValueError):
                exporter.verify_files(Path(folder), {"../private": "0" * 64})

    def test_original_recording_cannot_be_published(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ("diffusion.onnx", "vocoder.onnx", "conditioning.json", "manifest.json"):
                (root / name).write_bytes(b"browser asset")
            self.assertEqual(len(exporter.public_files(root)), 4)
            (root / "reference.wav").write_bytes(b"private recording")
            with self.assertRaisesRegex(ValueError, "reference.wav"):
                exporter.public_files(root)


if __name__ == "__main__":
    unittest.main()

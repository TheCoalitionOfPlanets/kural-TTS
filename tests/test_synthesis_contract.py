import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

from kittentts.get_model import KittenTTS
from kittentts.onnx_model import KittenTTS_1_Onnx, TextCleaner


class SynthesisContractTests(unittest.TestCase):
    def setUp(self):
        self.model = KittenTTS_1_Onnx.__new__(KittenTTS_1_Onnx)
        self.model.voices = {"voice": np.ones((10, 256), dtype=np.float32)}
        self.model.available_voices = ["voice"]
        self.model.voice_aliases = {"Test": "voice"}
        self.model.speed_priors = {}
        self.model.phonemizer = Mock()
        self.model.phonemizer.phonemize.return_value = ["hello"]
        self.model.text_cleaner = TextCleaner()
        self.model.preprocessor = lambda text: text
        self.model.session = Mock()
        self.model.session.run.return_value = [np.full(6000, 0.1, dtype=np.float32)]

    def test_empty_or_unspoken_text_is_rejected_before_inference(self):
        for text in ["", "   ", "..."]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.model.generate(text, "Test")
        for text in [None, 42, []]:
            with self.subTest(text=text), self.assertRaises(TypeError):
                self.model.generate(text, "Test")
        self.model.session.run.assert_not_called()

    def test_speed_is_validated_for_full_and_streaming_calls(self):
        for speed in [0, -1, float("nan"), float("inf"), "1", True]:
            for method in [self.model.generate, self.model.generate_stream]:
                with self.subTest(speed=speed, method=method), self.assertRaises(ValueError):
                    list(method("Hello", "Test", speed))
        self.model.session.run.assert_not_called()

    def test_invalid_voice_and_oversized_phonemes_fail_before_inference(self):
        with self.assertRaises(ValueError):
            self.model.generate("Hello", "Missing")
        self.model.phonemizer.phonemize.return_value = ["a" * 600]
        with self.assertRaisesRegex(ValueError, "too many phonemes"):
            self.model.generate("Hello", "Test")
        self.model.session.run.assert_not_called()

    def test_stream_and_full_audio_match(self):
        full = self.model.generate("Hello. Welcome.", "Test")
        streamed = np.concatenate(list(self.model.generate_stream("Hello. Welcome.", "Test")))
        np.testing.assert_array_equal(full, streamed)
        self.assertEqual(full.dtype, np.float32)

    def test_short_valid_audio_is_not_trimmed_to_empty(self):
        self.model.session.run.return_value = [np.full(100, 0.1, dtype=np.float32)]
        self.assertEqual(self.model.generate("Hello", "Test").size, 100)

    def test_invalid_model_output_fails_explicitly(self):
        for audio in [np.array([]), np.array([float("nan")]), np.array([float("inf")])]:
            self.model.session.run.return_value = [audio]
            with self.assertRaisesRegex(RuntimeError, "invalid audio"):
                self.model.generate("Hello", "Test")

    def test_file_output_cannot_relabel_audio_with_the_wrong_rate(self):
        with patch("kittentts.onnx_model.sf.write") as write:
            with self.assertRaisesRegex(ValueError, "Resample"):
                self.model.generate_to_file("Hello", "unused.wav", "Test", sample_rate=48000)
            write.assert_not_called()
            self.model.session.run.assert_not_called()

    def test_public_wrapper_preserves_clean_text_and_does_not_print_input(self):
        wrapper = KittenTTS.__new__(KittenTTS)
        wrapper.model = Mock()
        with redirect_stdout(io.StringIO()) as output:
            wrapper.generate("private input")
            wrapper.generate_to_file("private input", "unused.wav", clean_text=False)
        self.assertEqual(output.getvalue(), "")
        self.assertFalse(wrapper.model.generate_to_file.call_args.kwargs["clean_text"])

    def test_constructor_copies_configuration_and_uses_archive_voices(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "voices.npz"
            np.savez(archive, actual=np.ones((2, 256), dtype=np.float32))
            priors, aliases = {"actual": 1.0}, {"Friendly": "actual"}
            with patch("kittentts.onnx_model.ort.InferenceSession"), patch("kittentts.onnx_model.phonemizer.backend.EspeakBackend"):
                model = KittenTTS_1_Onnx(voices_path=archive, speed_priors=priors, voice_aliases=aliases)
            priors.clear()
            aliases.clear()
            self.assertEqual(model.speed_priors, {"actual": 1.0})
            self.assertEqual(model.available_voices, ["actual"])
            self.assertEqual(model.all_voice_names, ["Friendly"])
            archive.unlink()


if __name__ == "__main__":
    unittest.main()

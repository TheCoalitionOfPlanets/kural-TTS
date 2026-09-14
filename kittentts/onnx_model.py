import os
import math
from numbers import Real
import espeakng_loader
from phonemizer.backend.espeak.wrapper import EspeakWrapper
EspeakWrapper.set_library(espeakng_loader.get_library_path())
os.environ['ESPEAK_DATA_PATH'] = espeakng_loader.get_data_path()
import numpy as np
import phonemizer
import soundfile as sf
import onnxruntime as ort
from .preprocess import TextPreprocessor, chunk_text, normalize_text

def basic_english_tokenize(text):
    """Basic English tokenizer that splits on whitespace and punctuation."""
    import re
    tokens = re.findall(r"\w+|[^\w\s]", text)
    return tokens

class TextCleaner:
    def __init__(self):
        _pad = "$"
        _punctuation = ';:,.!?¡¿—…"«»"" '
        _letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
        _letters_ipa = "ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ"

        symbols = [_pad] + list(_punctuation) + list(_letters) + list(_letters_ipa)
        
        self.word_index_dictionary = {symbol: i for i, symbol in enumerate(symbols)}

    def __call__(self, text):
        indexes = []
        for char in text:
            try:
                indexes.append(self.word_index_dictionary[char])
            except KeyError:
                pass
        return indexes


class KittenTTS_1_Onnx:
    def __init__(self, model_path="kitten_tts_nano_preview.onnx", voices_path="voices.npz", speed_priors=None, voice_aliases=None, backend=None):
        """Initialize KittenTTS with model and voice data.
        
        Args:
            model_path: Path to the ONNX model file
            voices_path: Path to the voices NPZ file
        """
        self.model_path = model_path
        providers = []
        if backend == "cuda":
            providers = ["CUDAExecutionProvider"]
        elif backend == "amd_gpu":
            providers = ["ROCMExecutionProvider"]
        elif backend == "cpu":
            providers = ["CPUExecutionProvider"]
        elif backend is None:
            providers = []
        else:
            raise ValueError("Unsupported backend")
        with np.load(voices_path, allow_pickle=False) as archive:
            self.voices = {name: archive[name] for name in archive.files}
        
        self.session = ort.InferenceSession(model_path, providers=providers)
        
        self.phonemizer = phonemizer.backend.EspeakBackend(
            language="en-us", preserve_punctuation=True, with_stress=True
        )
        self.text_cleaner = TextCleaner()
        self.speed_priors = dict(speed_priors or {})
        
        # Available voices
        self.available_voices = list(self.voices)
        self.voice_aliases = dict(voice_aliases or {})
        if any(voice not in self.voices for voice in self.voice_aliases.values()):
            raise ValueError("Voice aliases must reference voices in the archive.")
        self.all_voice_names = list(self.voice_aliases) or self.available_voices.copy()

        self.preprocessor = TextPreprocessor(remove_punctuation=False)

    @staticmethod
    def _validate_text(text):
        if not isinstance(text, str):
            raise TypeError("Text must be a string.")
        if not text.strip() or not any(char.isalnum() for char in text):
            raise ValueError("Text must contain a spoken word or number.")

    @staticmethod
    def _validate_speed(speed):
        if isinstance(speed, bool) or not isinstance(speed, Real) or not math.isfinite(speed) or speed <= 0:
            raise ValueError("Speed must be a finite positive number.")
    
    def _prepare_inputs(self, text: str, voice: str, speed: float = 1.0) -> dict:
        """Prepare ONNX model inputs from text and voice parameters."""
        self._validate_text(text)
        self._validate_speed(speed)
        if not isinstance(voice, str):
            raise TypeError("Voice must be a string.")
        if voice in self.voice_aliases:
            voice = self.voice_aliases[voice]

        if voice not in self.available_voices:
            raise ValueError(f"Voice '{voice}' not available. Choose from: {self.available_voices}")
        
        if voice in self.speed_priors:
            speed = speed * self.speed_priors[voice]
        self._validate_speed(speed)
        if not np.isfinite(np.float32(speed)) or np.float32(speed) <= 0:
            raise ValueError("Speed is outside the model's supported numeric range.")
        
        # Phonemize the input text
        phonemes_list = self.phonemizer.phonemize([text])
        
        # Process phonemes to get token IDs
        phonemes = basic_english_tokenize(phonemes_list[0])
        phonemes = ' '.join(phonemes)
        tokens = self.text_cleaner(phonemes)
        
        # Add start and end tokens
        tokens.insert(0, 0)
        tokens.append(10)
        tokens.append(0)
        if len(tokens) > 512:
            raise ValueError("The phrase has too many phonemes. Add punctuation or shorten the text.")
        
        input_ids = np.array([tokens], dtype=np.int64)
        ref_id =  min(len(text), self.voices[voice].shape[0] - 1)
        ref_s = self.voices[voice][ref_id:ref_id+1]
        
        return {
            "input_ids": input_ids,
            "style": ref_s,
            "speed": np.array([speed], dtype=np.float32),
        }
    
    def normalize_text(self, text: str, locale: str = "en-US", return_spans: bool = False):
        return normalize_text(text, locale=locale, return_spans=return_spans)

    def generate(self, text: str, voice: str = "expr-voice-5-m", speed: float = 1.0, clean_text: bool=True) -> np.ndarray:
        out_chunks = list(self.generate_stream(text, voice, speed, clean_text=clean_text))
        return np.concatenate(out_chunks, axis=-1)

    def generate_stream(self, text: str, voice: str = "expr-voice-5-m", speed: float = 1.0, clean_text: bool = True):
        """Generate audio chunk-by-chunk as a generator.

        Yields:
            numpy.ndarray: Audio data for each text chunk.
        """
        self._validate_text(text)
        self._validate_speed(speed)
        if clean_text:
            text = self.preprocessor(text)
        self._validate_text(text)
        for text_chunk in chunk_text(text):
            yield self.generate_single_chunk(text_chunk, voice, speed)

    def generate_single_chunk(self, text: str, voice: str = "expr-voice-5-m", speed: float = 1.0) -> np.ndarray:
        """Synthesize speech from text.
        
        Args:
            text: Input text to synthesize
            voice: Voice to use for synthesis
            speed: Speech speed (1.0 = normal)
            
        Returns:
            Audio data as numpy array
        """
        onnx_inputs = self._prepare_inputs(text, voice, speed)
        
        outputs = self.session.run(None, onnx_inputs)
        
        # Trim audio
        audio = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
        if not audio.size or not np.isfinite(audio).all():
            raise RuntimeError("The model returned empty or invalid audio.")
        if audio.size > 5000:
            audio = audio[:-5000]

        return audio
    
    def generate_to_file(self, text: str, output_path: str, voice: str = "expr-voice-5-m", 
                          speed: float = 1.0, sample_rate: int = 24000, clean_text: bool=True) -> None:
        """Synthesize speech and save to file.
        
        Args:
            text: Input text to synthesize
            output_path: Path to save the audio file
            voice: Voice to use for synthesis
            speed: Speech speed (1.0 = normal)
            sample_rate: Audio sample rate
            clean_text: If true, it will cleanup the text. Eg. replace numbers with words.
        """
        if isinstance(sample_rate, bool) or sample_rate != 24000:
            raise ValueError("The model produces 24000 Hz audio. Resample it before using another sample rate.")
        audio = self.generate(text, voice, speed, clean_text=clean_text)
        sf.write(output_path, audio, sample_rate)

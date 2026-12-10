from pathlib import Path
from types import SimpleNamespace
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
import wave

from faster_whisper.audio import decode_audio

from whisper_worker import load_model, transcribe


class WhisperWorkerTest(unittest.TestCase):
    def test_model_uses_the_local_cpu_int8_profile(self):
        with patch("whisper_worker.WhisperModel") as factory:
            self.assertIs(load_model(), factory.return_value)
        factory.assert_called_once_with(
            "/opt/whisper-small",
            device="cpu",
            compute_type="int8",
            cpu_threads=2,
            num_workers=1,
            local_files_only=True,
        )

    def test_transcription_returns_text_and_timestamps(self):
        word = SimpleNamespace(start=1.2, end=1.7, word=" 안녕하세요")
        segment = SimpleNamespace(start=1.2, end=1.7, text=word.word, words=[word])
        info = SimpleNamespace(language="ko", duration=3.0, duration_after_vad=1.1)
        model = Mock()
        model.transcribe.return_value = (iter([segment]), info)

        result = transcribe(model, Path("/audio/meeting.wav"))

        model.transcribe.assert_called_once_with(
            "/audio/meeting.wav",
            language="ko",
            task="transcribe",
            beam_size=5,
            vad_filter=True,
            word_timestamps=True,
        )
        self.assertEqual(result["text"], "안녕하세요")
        self.assertEqual(result["segments"][0]["words"][0]["start"], 1.2)
        self.assertEqual(result["speechSeconds"], 1.1)

    def test_audio_file_decodes_with_the_locked_dependencies(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "sample.wav"
            with wave.open(str(path), "wb") as audio:
                audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                audio.writeframes(b"\0" * 32000)
            samples = decode_audio(str(path), sampling_rate=16000)
        self.assertEqual(len(samples), 16000)

    def test_silence_is_a_valid_empty_transcript(self):
        info = SimpleNamespace(language="ko", duration=3.0, duration_after_vad=0.0)
        model = Mock()
        model.transcribe.return_value = (iter(()), info)

        result = transcribe(model, Path("/audio/silence.wav"))

        self.assertEqual(result["text"], "")
        self.assertEqual(result["segments"], [])
        self.assertEqual(result["speechSeconds"], 0.0)

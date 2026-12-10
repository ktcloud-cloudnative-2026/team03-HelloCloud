import argparse
import json
import sys
from pathlib import Path

from faster_whisper import WhisperModel


MODEL_PATH = Path("/opt/whisper-small")


def load_model():
    return WhisperModel(
        str(MODEL_PATH),
        device="cpu",
        compute_type="int8",
        cpu_threads=2,
        num_workers=1,
        local_files_only=True,
    )


def transcribe(model, audio_path: Path) -> dict:
    segments, info = model.transcribe(
        str(audio_path),
        language="ko",
        task="transcribe",
        beam_size=5,
        vad_filter=True,
        word_timestamps=True,
    )
    entries = [
        {
            "start": segment.start,
            "end": segment.end,
            "text": segment.text,
            "words": [
                {"start": word.start, "end": word.end, "text": word.word}
                for word in (segment.words or [])
            ],
        }
        for segment in segments
    ]
    return {
        "language": info.language,
        "durationSeconds": info.duration,
        "speechSeconds": info.duration_after_vad,
        "text": "".join(segment["text"] for segment in entries).strip(),
        "segments": entries,
    }


def main():
    parser = argparse.ArgumentParser(description="Transcribe one Korean meeting recording.")
    parser.add_argument("audio", type=Path)
    args = parser.parse_args()
    if not args.audio.is_file():
        parser.error("audio must be a file")
    result = transcribe(load_model(), args.audio)
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
    print()


if __name__ == "__main__":
    main()

"""Draft timed speech segments from a bounded window of OpenStudio's prepared picture audio."""
import argparse
import importlib.util
import json
import math
import os
from pathlib import Path

spec = importlib.util.spec_from_file_location("dialogue_alignment", Path(__file__).with_name("dialogue_alignment.py"))
alignment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(alignment)
common = alignment.asr.common
MAX_ROWS = 256


def load_interval(request):
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly

    path = common.plain(request["filePath"])
    offset, duration, mode = request["offset"], request["duration"], request["channelMode"]
    if (type(offset) not in (float, int) or not 0 <= offset <= 86400 or
            type(duration) not in (float, int) or not .25 <= duration <= 300 or mode not in ("mix", "microphones")):
        raise ValueError("Choose 0.25 to 300 seconds of prepared picture audio.")
    windows = []
    with sf.SoundFile(path) as source:
        if source.samplerate != 48000 or source.channels not in (1, 2) or source.format not in ("WAV", "WAVEX", "RF64"):
            raise ValueError("Reimport the linked picture to prepare its audio.")
        if mode == "microphones" and source.channels != 2:
            raise ValueError("Two isolated microphone channels are required.")
        first, end = (math.floor(s * 48000 + .5) for s in (offset, offset + duration))
        if end > len(source):
            raise ValueError("The draft window extends beyond the audio.")
        source.seek(first)
        remaining = end - first
        # Work in 10-second blocks. Retain only 16 kHz samples for inference.
        while remaining:
            count = min(480000, remaining)
            block = source.read(count, dtype="float32", always_2d=True)
            if len(block) != count or not np.isfinite(block).all():
                raise ValueError("Invalid samples in the linked audio.")
            windows.append(resample_poly(block, 1, 3, axis=0))
            remaining -= count
    audio = np.concatenate(windows)
    if mode == "microphones":
        if np.array_equal(audio[:, 0], audio[:, 1]) and np.any(audio[:, 0]):
            raise ValueError("The two channels are identical. Choose mixed soundtrack.")
        return [(audio[:, 0], "left"), (audio[:, 1], "right")]
    mixed = audio.mean(axis=1)
    channel_power = np.mean(audio ** 2, axis=0)
    if np.mean(mixed ** 2) < .1 * max(channel_power):
        mixed = audio[:, int(np.argmax(channel_power))]
    return [(mixed, "mix")]


def speech_windows(samples):
    """Trim quiet boundaries and split at sustained pauses before decoding."""
    import numpy as np
    frame = 320  # 20 ms at 16 kHz
    padded = np.pad(samples, (0, (-len(samples)) % frame))
    levels = np.sqrt(np.mean(padded.reshape(-1, frame) ** 2, axis=1))
    threshold = max(1e-6, min(.001, float(levels.max()) * .008))
    active = np.flatnonzero(levels > threshold)
    for island in np.split(active, np.flatnonzero(np.diff(active) > 40) + 1):
        if island.size:
            yield max(0, (int(island[0]) - 4) * frame), min(len(samples), (int(island[-1]) + 6) * frame)


def draft(root, request):
    import numpy as np
    language = request["language"]
    if language not in ("en", "es", "de"):
        raise ValueError("Choose English, Spanish or German for picture transcription.")
    audio = load_interval(request)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
    import torch
    from transformers import pipeline
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    processor, tokenizer, model = alignment.load_model(root, language)
    recognize = pipeline("automatic-speech-recognition", model=model, tokenizer=tokenizer,
                         feature_extractor=processor.feature_extractor, device=-1)
    rows = []
    for samples, channel in audio:
        for first, last in speech_windows(samples):
            window = np.ascontiguousarray(samples[first:last])
            output = recognize({"array": window, "sampling_rate": 16000}, return_timestamps=True,
                               generate_kwargs={"do_sample": False, "num_beams": 1,
                               **({"language": language, "task": "transcribe"} if language != "en" else {})})
            chunks = [chunk for chunk in output["chunks"] if chunk["text"].strip()]
            for i, chunk in enumerate(chunks):
                text = chunk["text"].strip()
                start, end = chunk["timestamp"]
                # The first/last segment shares the measured outer bounds of this active window.
                if i == 0:
                    start = 0
                if i == len(chunks) - 1:
                    end = len(window) / 16000
                if start is None or end is None or not math.isfinite(start) or not math.isfinite(end):
                    continue
                start = (first + max(0, round(start * 16000))) / 16000
                end = min(request["duration"], (first + min(len(window), round(end * 16000))) / 16000)
                if end <= start:
                    continue
                if len(text) > 1000 or len(rows) >= MAX_ROWS:
                    raise ValueError("Choose a shorter range to review all of its speech.")
                rows.append(dict(start=start, end=end, text=text, channel=channel))
    rows.sort(key=lambda row: (row["start"], row["end"], row["channel"]))
    return {"success": True, "rows": rows, "language": language,
            "modelRevision": alignment.REVISION if language == "en" else alignment.MULTILINGUAL_REVISION}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("root", "request", "result"):
        parser.add_argument("--" + key, required=True, type=Path)
    args = parser.parse_args()
    try:
        request = json.loads(common.plain(args.request).read_text(encoding="utf-8-sig"))
        result = draft(common.plain(args.root), request)
    except Exception as exc:
        result = {"success": False, "error": str(exc)[:1200]}
    common.write_json(args.result, result)
    raise SystemExit(0 if result["success"] else 1)

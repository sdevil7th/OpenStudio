"""Independently transcribe retained VoiceDesign QA takes from explicit saved projects."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import unicodedata

import reference_asr


def normalized(text):
    return "".join(c for c in unicodedata.normalize("NFC", text.casefold()) if c.isalnum())


def read_takes(project):
    document = json.loads(project.read_text("utf-8"))["productionDocument"]
    for voice in document["voices"]:
        design = voice.get("design")
        if not design:
            continue
        cue = next(c for c in document["cues"] if c["id"] == design["cueId"])
        sources = [t for t in cue["dialogue"]["takes"] if t["voiceId"] == voice["id"]]
        if len(sources) != 1 or sources[0]["offset"] != 0 or sources[0]["duration"] != design["duration"]:
            raise ValueError(f"Retained take window differs from its generated source: {voice['id']}")
        origin = design["origin"]
        if (cue["text"] != design["text"] or cue["dialogue"]["language"].split("-")[0] != design["language"]
                or origin.get("provider") != "qwen3-voice-design" or origin["seed"] != 42):
            raise ValueError(f"Retained cue provenance changed: {voice['id']}")
        script_hash = hashlib.sha256(design["text"].encode()).hexdigest()
        if "scriptHash" in origin and script_hash != origin["scriptHash"]:
            raise ValueError(f"Saved script fingerprint differs: {voice['id']}")
        source = Path(voice["filePath"])
        if not source.is_absolute():
            source = project.parent / source
        if reference_asr.common.digest(source) != origin["sampleSha256"]:
            raise ValueError(f"Retained WAV changed: {source}")
        yield design, source, project


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, nargs="+", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--runtime", type=Path, required=True)
    args = parser.parse_args()
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    reference_asr.verify_model(args.runtime, multilingual=True)
    import numpy as np
    import soundfile as sf
    import torch
    from scipy.signal import resample_poly
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    checkpoint = reference_asr.model_path(args.runtime, multilingual=True)
    processor = WhisperProcessor.from_pretrained(checkpoint, local_files_only=True)
    model = WhisperForConditionalGeneration.from_pretrained(checkpoint, local_files_only=True).eval()
    manifest = reference_asr.manifest(multilingual=True)
    takes = [take for project in args.project for take in read_takes(project)]
    if len({design["language"] for design, _, _ in takes}) != len(takes) or not takes:
        raise ValueError("Supply exactly one retained take per tested language.")
    if len({(d["origin"]["modelRevision"], d["origin"]["descriptionHash"]) for d, _, _ in takes}) != 1:
        raise ValueError("The projects use different generation models or directions.")
    results = []
    with torch.inference_mode():
        for design, source, project in takes:
            with sf.SoundFile(source) as file:
                if file.format != "WAV" or file.subtype != "PCM_24" or file.samplerate != 24000 or file.channels != 1:
                    raise ValueError(f"Unexpected audio format: {source}")
                audio = file.read(dtype="float32")
            if (len(audio) != round(24000 * design["duration"]) or not np.isfinite(audio).all()
                    or np.max(np.abs(audio)) < .000001):
                raise ValueError(f"Incomplete or silent audio: {source}")
            features = processor(resample_poly(audio, 2, 3), sampling_rate=16000, return_tensors="pt",
                                 return_attention_mask=True)
            # Only language and transcription task condition the decoder; never pass the cue text.
            ids = model.generate(features.input_features, attention_mask=features.attention_mask,
                                 language=design["language"], task="transcribe", max_new_tokens=48, do_sample=False)
            recognized = processor.batch_decode(ids, skip_special_tokens=True)[0].strip()
            expected = design["text"]
            results.append({"language": design["language"], "expected": expected, "decoded": recognized,
                            "exactMatch": expected == recognized, "normalizedMatch": normalized(expected) == normalized(recognized),
                            "frames": len(audio), "sampleRate": 24000, "peak": float(np.max(np.abs(audio))),
                            "rms": float(np.sqrt(np.mean(np.square(audio, dtype="float64")))), "project": str(project),
                            "filePath": str(source), "sha256": design["origin"]["sampleSha256"]})
    report = {"recognizer": "openai/whisper-tiny", "recognizerRevision": manifest["revision"],
              "generatorRevision": takes[0][0]["origin"]["modelRevision"],
              "directionHash": takes[0][0]["origin"]["descriptionHash"],
              "mode": "Offline greedy transcription with language only; no reference text, retries or edits.",
              "normalization": "NFC casefold, retain alphanumeric characters including accents; ignore boundaries and punctuation.",
              "subjectiveQuality": "not_asserted", "results": results}
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"cues": len(results), "exact": sum(r["exactMatch"] for r in results),
                      "normalized": sum(r["normalizedMatch"] for r in results)}))


if __name__ == "__main__":
    main()

"""Optional original-voice samples. Explicit weight setup; offline CPU inference.

The native owner supplies a DPAPI file on Windows or a private socket on POSIX.
No description, script or generated audio is sent to the model host.
"""
from __future__ import annotations
import argparse
import importlib.util
import json
import math
import os
from pathlib import Path
import shutil
import sys
import time

spec = importlib.util.spec_from_file_location("voice_clone", Path(__file__).with_name("voice_clone.py"))
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
ProtocolError = common.ProtocolError


def manifest():
    return json.loads(Path(__file__).with_name("voice-design-model.json").read_text("utf-8"))


def runtime(root):
    ready = json.loads(common.plain(root / "ready.json").read_text("utf-8"))
    clone = common.manifest()
    if (ready.get("id") != clone["id"] or ready.get("revision") != clone["revision"]
            or ready.get("requirementsSha256") != common.digest(common.runtime_requirements())):
        raise ProtocolError("Set up the pinned local voice-reference environment first.")


def marker_mtime(path):
    # JUCE's Linux File::getLastModificationTime reports whole POSIX seconds.
    # This is a fast status hint only. Inference verifies every pinned digest.
    ns = path.stat().st_mtime_ns
    return ns // 1_000_000_000 * 1000 if sys.platform == "linux" else ns // 1_000_000


def setup(root):
    runtime(root)
    destination = common.plain(root / "voice-design")
    destination.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(destination).free < 12 * 1024**3:
        raise ProtocolError("Voice design setup needs 12 GiB free disk space.")
    ready = destination / "ready.json"
    ready.unlink(missing_ok=True)
    pinned = manifest()
    common.install_model(destination, pinned, root, common.manifest())
    licenses = common.plain(destination / "licenses")
    licenses.mkdir(exist_ok=True)
    for name in ("voice-design-licenses.md", "voice-clone-Apache-2.0.txt"):
        shutil.copyfile(Path(__file__).with_name(name), common.plain(licenses / name))
    common.write_json(ready, {"version": 1, "id": pinned["id"], "manifestSha256": common.digest(Path(__file__).with_name("voice-design-model.json")),
                              "files": [{"path": item["path"], "mtimeMs": marker_mtime(destination / "model" / item["path"])} for item in pinned["files"]]})
    return {"success": True, "ready": True}


def controls(request):
    description, text = request.get("description"), request.get("text")
    for value, maximum in [(description, 600), (text, 160)]:
        if not isinstance(value, str) or not value.strip() or len(value) > maximum or value != value.strip() or any(ord(c) < 32 and c not in "\n\t" for c in value):
            raise ProtocolError("Enter a voice description (1–600 characters) and a sample script (1–160 characters).")
    language = request.get("language")
    if language not in common.LANGUAGES or type(request.get("seed")) is not int or request["seed"] != 42:
        raise ProtocolError("Choose an explicit supported design language and the fixed seed.")
    return description, text, language


def _design_weights(stream, torch):
    """Expand the verified BF16 checkpoint one tensor at a time, largest first."""
    keys = sorted(stream.keys(), key=lambda key: -math.prod(stream.get_slice(key).get_shape()))
    if not keys or any(stream.get_slice(key).get_dtype() != "BF16" for key in keys):
        raise ProtocolError("Unexpected VoiceDesign weight format. Check the pinned model.")
    return {key: stream.get_tensor(key).to(torch.float32) for key in keys}


def _load_design(folder, torch, wrapper):
    from qwen_tts.core.models import Qwen3TTSForConditionalGeneration, Qwen3TTSProcessor
    from safetensors import safe_open

    # Transformers 4.57.3 defaults to mapping the entire source file. The
    # Windows copy-on-write reservation overlaps the expanded FP32 weights.
    # Restrict this hook to the pinned model and this worker. Leave tokenizer
    # loading, key validation and generation defaults with the upstream class.
    class VoiceDesignCPU(Qwen3TTSForConditionalGeneration):
        @classmethod
        def _load_pretrained_model(cls, model, state_dict, checkpoint_files, source, **kwargs):
            if state_dict is not None or [Path(p) for p in checkpoint_files or ()] != [folder / "model.safetensors"]:
                raise ProtocolError("Unexpected VoiceDesign checkpoint layout. Check the pinned model.")
            with safe_open(checkpoint_files[0], framework="pt", device="cpu", backend="pread") as stream:
                weights = _design_weights(stream, torch)
            return super()._load_pretrained_model(model, weights, None, source, **kwargs)

    model = VoiceDesignCPU.from_pretrained(str(folder), device_map="cpu", dtype=torch.float32,
                                         attn_implementation="sdpa", local_files_only=True, use_safetensors=True)
    processor = Qwen3TTSProcessor.from_pretrained(str(folder), fix_mistral_regex=True, local_files_only=True)
    return wrapper(model=model, processor=processor, generate_defaults=model.generate_config)


def generate(root, request_path, target, *, private_request=None):
    runtime(root)
    pinned = manifest()
    destination = common.plain(root / "voice-design")
    ready = json.loads(common.plain(destination / "ready.json").read_text("utf-8"))
    if ready.get("id") != pinned["id"] or ready.get("manifestSha256") != common.digest(Path(__file__).with_name("voice-design-model.json")):
        raise ProtocolError("Set up the pinned optional voice design model explicitly.")
    try:
        common.verify_for_inference(destination, pinned)
    except ProtocolError:
        (destination / "ready.json").unlink(missing_ok=True)
        raise ProtocolError("Voice design weights are missing or changed. Repair the optional model setup.")
    description, text, language = controls(private_request if private_request is not None
                                           else common.unprotect(common.plain(request_path)))
    import numpy as np
    import soundfile as sf
    torch, Qwen3TTSModel = common.import_offline_runtime()
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    torch.manual_seed(42)
    began = time.monotonic()
    model = _load_design(destination / "model", torch, Qwen3TTSModel)
    model.model.eval()
    if getattr(model.model.config, "tts_model_type", None) != "voice_design" or language.lower() not in (model.get_supported_languages() or []):
        raise ProtocolError("The installed VoiceDesign checkpoint does not support the requested language.")
    original = model.model.talker.generate
    def checked(*args, **kwargs):
        generated = original(*args, **kwargs)
        if not common.ended_with_eos(generated, model.model.config.talker_config.codec_eos_token_id):
            raise ProtocolError("Voice design reached its token cap without end-of-speech. No sample was published; shorten the script explicitly.")
        return generated
    model.model.talker.generate = checked
    with torch.inference_mode():
        waves, rate = model.generate_voice_design(text=text, language=language, instruct=description, max_new_tokens=250)
    wave = np.asarray(waves[0])
    if rate != 24000 or wave.ndim != 1 or not 0 < len(wave) < rate*20 or not np.isfinite(wave).all() or np.max(np.abs(wave)) < .000001:
        raise ProtocolError("Voice design returned invalid or overlong audio.")
    with common.plain(target).open("xb") as output:
        sf.write(output, wave, rate, format="WAV", subtype="PCM_24")
        output.flush()
        os.fsync(output.fileno())
    return {"success": True, "modelRevision": pinned["revision"], "policy": "qwen-design-seed42-max250-v1", "endOfSpeech": True,
            "sampleRate": rate, "frames": len(wave), "seconds": time.monotonic()-began, "seed": 42, "language": language}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--setup", action="store_true")
    parser.add_argument("--request", type=Path)
    parser.add_argument("--private-stdin", action="store_true")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--result", type=Path, required=True)
    args = parser.parse_args()
    try:
        root = common.plain(args.root)
        if args.setup:
            result = setup(root)
        elif os.name == "nt" and args.request and not args.private_stdin:
            result = generate(root, args.request, args.output)
        elif os.name == "posix" and args.private_stdin and not args.request:
            result = generate(root, None, args.output, private_request=common.read_private_reference(sys.stdin.buffer))
        else:
            raise ProtocolError("Use the native private channel for voice design.")
        common.write_json(args.result, result)
        return 0
    except Exception as error:
        common.write_json(args.result, {"success": False, "error": str(error) if isinstance(error, ProtocolError) else "Local voice design failed ("+type(error).__name__+"). Check setup and retry explicitly."})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

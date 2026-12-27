"""Explicit model setup and local English drafts. No plaintext draft files."""
from __future__ import annotations
import argparse
import base64
import ctypes
import importlib.util
import io
import json
import math
import os
from pathlib import Path
import shutil
import socket
import sys
import urllib.request

# -I excludes the script directory from sys.path. Load only our packaged helper.
spec = importlib.util.spec_from_file_location("voice_clone", Path(__file__).with_name("voice_clone.py"))
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
ProtocolError = common.ProtocolError


def manifest_path(multilingual=False):
    name = "alignment-multilingual-model.json" if multilingual else "reference-asr-model.json"
    return Path(__file__).with_name(name)


def model_path(root, multilingual=False):
    return root / ("alignment-multilingual" if multilingual else "reference-asr") / "model"


def manifest(multilingual=False):
    return json.loads(manifest_path(multilingual).read_text("utf-8"))


def check_runtime(root):
    ready = json.loads(common.plain(root / "ready.json").read_text("utf-8"))
    clone = common.manifest()
    if (ready.get("id") != clone["id"] or ready.get("revision") != clone["revision"]
            or ready.get("requirementsSha256") != common.digest(common.runtime_requirements())):
        raise ProtocolError("Set up the pinned local speech environment first.")


def setup(root, multilingual=False):
    check_runtime(root)
    model = common.plain(model_path(root, multilingual))
    model.mkdir(parents=True, exist_ok=True)
    ready = model.parent / "ready.json"
    ready.unlink(missing_ok=True)
    if shutil.disk_usage(model).free < 512 * 1024**2:
        raise ProtocolError("Reference transcription setup needs 512 MiB free disk space.")
    for item in manifest(multilingual)["files"]:
        target = common.plain(model / item["path"])
        if target.is_file() and target.stat().st_size == item["size"] and common.digest(target) == item["sha256"]:
            continue
        stage = common.plain(target.with_suffix(target.suffix + ".download"))
        size = 0
        stage.unlink(missing_ok=True)
        with urllib.request.urlopen(item["url"], timeout=60) as response, stage.open("xb") as output:
            while block := response.read(1024 * 1024):
                size += len(block)
                if size > item["size"]:
                    raise ProtocolError("Transcription model exceeded its pinned size.")
                output.write(block)
            output.flush()
            os.fsync(output.fileno())
        if size != item["size"] or common.digest(stage) != item["sha256"]:
            stage.unlink(missing_ok=True)
            raise ProtocolError("Transcription model checksum failed. Retry setup explicitly.")
        stage.replace(target)
    verify_model(root, multilingual)
    license_file = "voice-clone-Apache-2.0.txt" if multilingual else "reference-asr-MIT.txt"
    shutil.copyfile(Path(__file__).with_name(license_file), common.plain(model.parent / "LICENSE.txt"))
    common.write_json(ready, {"id": manifest(multilingual)["id"], "manifestSha256": common.digest(manifest_path(multilingual))})
    return {"success": True}


def verify_model(root, multilingual=False):
    for item in manifest(multilingual)["files"]:
        file = common.plain(model_path(root, multilingual) / item["path"])
        if not file.is_file() or file.stat().st_size != item["size"] or common.digest(file) != item["sha256"]:
            raise ProtocolError("The pinned transcription model is missing or changed. Run explicit setup again.")


def reference_audio(ref, expected):
    if not isinstance(expected, dict):
        raise ProtocolError("Invalid reference transcription request.")
    for key in ("id", "sha256", "label", "rights", "scope", "evidence", "createdAt", "start", "duration", "sampleRate", "origin"):
        if ref.get(key) != expected.get(key):
            raise ProtocolError("The selected reference changed before transcription.")
    common.reference_prompt(ref, expected)  # Also checks protected transcript revision.
    raw = base64.b64decode(ref["audio"], validate=True)
    if len(raw) > 2 * 1024**2 or common.hashlib.sha256(raw).hexdigest() != expected["sha256"]:
        raise ProtocolError("The protected reference audio changed.")
    return raw


def draft_text(text):
    if not isinstance(text, str):
        raise ProtocolError("Transcription returned invalid text.")
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not 1 <= len(text.encode("utf-16-le")) // 2 <= 1000 or any(ord(c) < 32 and c not in "\t\n" for c in text):
        raise ProtocolError("Transcription returned empty or oversized text. Enter the words manually.")
    return text


def protect(value):
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    raw = json.dumps(value, ensure_ascii=True).encode("utf-8")
    buf = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
    source, output = Blob(len(raw), buf), Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    crypt.CryptProtectData.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.c_void_p,
                                     ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    if not crypt.CryptProtectData(ctypes.byref(source), "OpenStudio reference draft", None, None, None, 1, ctypes.byref(output)):
        raise ProtocolError("The transcription draft could not be protected.")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    try:
        return base64.b64encode(ctypes.string_at(output.data, output.size)).decode("ascii")
    finally:
        ctypes.memset(buf, 0, len(buf))
        kernel.LocalFree(output.data)


def transcribe(root, request, reference, *, private_record=None):
    check_runtime(root)
    verify_model(root)
    expected = request["reference"]
    raw = reference_audio(private_record if private_record is not None
                          else common.unprotect(common.plain(reference)), expected)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    import numpy as np
    import soundfile as sf
    import torch
    from scipy.signal import resample_poly
    from transformers import WhisperProcessor, WhisperForConditionalGeneration
    audio, rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    if (rate != expected["sampleRate"] or audio.shape[1] != 1 or not 3 <= len(audio) / rate <= 15
            or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .001):
        raise ProtocolError("Reference audio no longer meets the bounded speech requirements.")
    divisor = math.gcd(rate, 16000)
    samples = resample_poly(audio[:, 0], 16000 // divisor, rate // divisor) if rate != 16000 else audio[:, 0]
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    local = str(root / "reference-asr" / "model")
    processor = WhisperProcessor.from_pretrained(local, local_files_only=True, trust_remote_code=False)
    model = WhisperForConditionalGeneration.from_pretrained(local, local_files_only=True, trust_remote_code=False,
                                                            use_safetensors=True, torch_dtype=torch.float32).eval()
    inputs = processor(samples, sampling_rate=16000, return_tensors="pt", return_attention_mask=True)
    with torch.inference_mode():
        # Whisper's plain tensor response strips EOS. The structured short-form
        # output preserves it, so a token-capped fragment cannot pass as complete.
        generated = model.generate(**inputs, do_sample=False, num_beams=1, max_new_tokens=256,
                                   return_timestamps=False, return_dict_in_generate=True)
        tokens = generated.sequences
    if tokens.shape[1] < 2 or int(tokens[0, -1]) != model.config.eos_token_id:
        raise ProtocolError("Transcription reached its token bound. Enter the words manually.")
    words = draft_text(processor.batch_decode(tokens, skip_special_tokens=True)[0])
    if private_record is not None:
        return words
    return {"success": True, "draftEnvelope": protect({"version": 1, "model": manifest()["id"],
            "reference": expected, "transcriptText": words})}


def transcribe_private(root, stream):
    # A single full-duplex socket is inherited as stdin. Only the native owner
    # can seal the draft with the current user's Keychain or Secret Service key.
    request = common.read_private_reference(stream)
    record = request.get("record")
    if not isinstance(record, dict):
        raise ProtocolError("Missing private voice reference.")
    words = transcribe(root, request, None, private_record=record)
    data = draft_text(words).encode("utf-8")
    with socket.socket(fileno=os.dup(stream.fileno())) as channel:
        channel.settimeout(10)
        channel.sendall(data)
    return {"success": True, "draftBytes": len(data)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--result", required=True, type=Path)
    parser.add_argument("--setup", action="store_true")
    parser.add_argument("--multilingual-alignment", action="store_true")
    parser.add_argument("--request", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--private-stdin", action="store_true")
    args = parser.parse_args()
    try:
        root = common.plain(args.root)
        if args.setup:
            result = setup(root, args.multilingual_alignment)
        elif os.name == "nt" and args.request and args.reference and not args.private_stdin:
            result = transcribe(root, json.loads(common.plain(args.request).read_text("utf-8-sig")), args.reference)
        elif os.name == "posix" and args.private_stdin and not args.request and not args.reference:
            result = transcribe_private(root, sys.stdin.buffer)
        else:
            raise ProtocolError("Use the native private channel for reference transcription.")
        common.write_json(args.result, result)
    except Exception as error:
        common.write_json(args.result, {"success": False, "error": str(error) if type(error) is ProtocolError else "Local reference transcription failed. Check setup or enter the words manually."})
        sys.exit(1)

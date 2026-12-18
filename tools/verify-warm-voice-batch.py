"""Run with the installed cloning runtime's Python, using the owned artificial QA WAV."""
import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import wave


def protect(data):
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    buf = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source, output = Blob(len(data), buf), Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    if not crypt.CryptProtectData(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(output.data, output.size)
    finally:
        kernel.LocalFree(output.data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--artificial-reference", type=Path, required=True)
    args = parser.parse_args()
    args.output.parent.mkdir(exist_ok=True, parents=True)
    worker = Path(__file__).with_name("voice_clone.py").resolve()
    manifest = json.loads(worker.with_name("voice-clone-model.json").read_text())
    installed = Path(os.environ["APPDATA"]) / "OpenStudio/VoiceCloning" / manifest["id"]
    # Isolate all protected test references, request staging and output from the user's vault.
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        base = Path(temp).resolve()
        root = base / manifest["id"]
        for name in ["ready.json", *("model/" + item["path"] for item in manifest["files"])]:
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.link(installed / name, dest)
            except OSError:
                shutil.copyfile(installed / name, dest)
        ref_id = uuid.uuid4().hex
        with wave.open(str(args.artificial_reference), "rb") as source:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as output:
                output.setparams(source.getparams())
                output.writeframes(source.readframes(source.getframerate() * 7))
            audio, rate = buf.getvalue(), source.getframerate()
        metadata = dict(id=ref_id, sha256=hashlib.sha256(audio).hexdigest(), sampleRate=rate, start=0,
                        duration=7, createdAt=1, label="Artificial eSpeak QA", rights="permission",
                        scope="Local automated QA only", evidence="Original artificial eSpeak QA fixture, no recorded speaker")
        ref_file = base / "references" / (ref_id + ".voice")
        ref_file.parent.mkdir()
        def publish_reference(meta):
            ref_file.write_bytes(protect(json.dumps({**meta, "version": 1, "audio": base64.b64encode(audio).decode()}).encode()))
        publish_reference(metadata)
        project = base / uuid.uuid4().hex
        project.mkdir()
        args0 = [sys.executable, "-I", str(worker), "--root", str(root)]
        def request(text):
            folder = project / uuid.uuid4().hex
            folder.mkdir()
            capture = dict(provider="qwen3-local", projectId=project.name, requestId=folder.name,
                           text=text, rate=1, language="English", clone=metadata)
            (folder / "clone-input.json").write_text(json.dumps(capture))
            return folder
        phrases = ["Good morning.", "See you soon."]
        cold = []
        for phrase in phrases:
            folder = request(phrase)
            began = time.monotonic()
            subprocess.run(args0 + ["--request", str(folder / "clone-input.json"), "--output", str(folder / "clone-output.wav"),
                                   "--reference", str(ref_file), "--result", str(folder / "clone-result.json")],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=900)
            cold.append(dict(seconds=round(time.monotonic()-began, 3), sha256=hashlib.sha256((folder/"clone-output.wav").read_bytes()).hexdigest()))
        warm = []
        with subprocess.Popen(args0 + ["--batch-project", str(project)], stdin=subprocess.PIPE,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
            try:
                for index, phrase in enumerate([*phrases, phrases[0]]):
                    if index == 2:
                        publish_reference({**metadata, "scope": "Permission changed since capture"})
                    folder = request(phrase)
                    began = time.monotonic()
                    process.stdin.write(folder.name.encode() + b"\n")
                    process.stdin.flush()
                    report = folder / "clone-result.json"
                    while not report.exists():
                        if process.poll() is not None or time.monotonic()-began > 900:
                            raise RuntimeError("Worker exited or timed out before its response")
                        time.sleep(.02)
                    reply = json.loads(report.read_text())
                    if index == 2:
                        assert not reply["success"] and not (folder/"clone-output.wav").exists()
                        continue
                    assert reply["success"] and reply["endOfSpeech"] and reply["language"] == "English"
                    assert reply["reusedPrompt"] == (index == 1) and reply["reusedModel"] == (index == 1)
                    fingerprint = hashlib.sha256((folder/"clone-output.wav").read_bytes()).hexdigest()
                    assert fingerprint == cold[index]["sha256"], "Fresh and warm PCM files differ"
                    warm.append(dict(seconds=round(time.monotonic()-began, 3), sha256=fingerprint,
                                     reusedModel=reply["reusedModel"], reusedPrompt=reply["reusedPrompt"]))
                assert process.wait(timeout=15) == 1  # Rejected permission revision retires the worker.
            finally:
                if process.poll() is None:
                    process.kill()
        args.output.write_text(json.dumps(dict(cold=cold, batch=warm, changedPermissionRejected=True,
                                               workerRetired=True, subjectiveListening="not_asserted"), indent=2))


if __name__ == "__main__":
    main()

"""Bounded Windows local cloning worker. No reference/text network path.

Only explicit --setup downloads the pinned runtime/model. Inference requires
local files and accepts a DPAPI-protected owned reference. Only a reviewed batch
keeps a single model and prompt in memory until completion, timeout or cancellation.
The native owner bounds/terminates this entire process tree on cancel/timeout.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import threading
from typing import NamedTuple
import urllib.request
import venv


class ProtocolError(ValueError):
    """Only these fixed messages may leave the private worker."""


def digest(path):
    with Path(path).open("rb") as f:
        return stream_digest(f)


def stream_digest(stream):
    h = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(block)
    return h.hexdigest()


def plain(path):
    path = Path(path).absolute()
    if any(p.is_symlink() or (p.exists() and getattr(p.stat(), "st_file_attributes", 0) & 0x400)
           for p in [path, *path.parents]):
        raise ProtocolError("Linked cloning paths are unsupported.")
    return path


def write_json(path, data):
    path = plain(path)
    stage = path.with_suffix(".pending")
    with stage.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=True)
        f.flush()
        os.fsync(f.fileno())
    stage.replace(path)


def manifest():
    return json.loads(Path(__file__).with_name("voice-clone-model.json").read_text(encoding="utf-8"))


class FileIdentity(NamedTuple):
    device: int
    inode: int
    size: int
    modified: int
    changed: int | None


def file_identity(stream):
    info = os.fstat(stream.fileno())
    change = info.st_ctime_ns
    if os.name == "nt":
        # Windows st_ctime is creation time. FileBasicInfo.ChangeTime also
        # changes on rewrites that restore the old last-write timestamp.
        import ctypes
        import msvcrt
        basic = (ctypes.c_int64 * 5)()  # four FILETIMEs and padded file attributes
        handle = ctypes.c_void_p(msvcrt.get_osfhandle(stream.fileno()))
        available = ctypes.windll.kernel32.GetFileInformationByHandleEx(
            handle, 0, ctypes.byref(basic), ctypes.sizeof(basic))
        change = basic[3] if available else None
    return FileIdentity(info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, change)


def verify_model(root, spec, previous=None):
    checked = {}
    for item in spec["files"]:
        file = plain(root / "model" / item["path"])
        key = (file, item["sha256"])
        if not file.is_file():
            raise ProtocolError("The pinned cloning model is missing or changed. Run explicit setup again.")
        with file.open("rb") as stream:
            state = file_identity(stream)
            if state.size != item["size"]:
                raise ProtocolError("The pinned cloning model is missing or changed. Run explicit setup again.")
            can_reuse = state.inode and state.changed and previous is not None and previous.get(key) == state
            if not can_reuse and (stream_digest(stream) != item["sha256"] or file_identity(stream) != state):
                raise ProtocolError("The pinned cloning model is missing or changed. Run explicit setup again.")
            checked[key] = state
    return checked


def import_offline_runtime():
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    import torch
    from qwen_tts import Qwen3TTSModel
    return torch, Qwen3TTSModel


def verify_for_inference(root, spec, previous=None):
    """Overlap cold imports with SHA-256. No checkpoint loads until both finish."""
    if previous is not None:
        return verify_model(root, spec, previous)
    with ThreadPoolExecutor(max_workers=1) as pool:
        checked = pool.submit(verify_model, root, spec)
        import_offline_runtime()
        verified = checked.result()
    # If imports ran longer, recheck the file identities before handing off.
    return verify_model(root, spec, verified)


def install_model(folder, spec, peer_folder, peer_spec):
    """Share identical pinned files by hard link. Each pack owns its own names."""
    peers = {(i["sha256"], i["size"]): i["path"] for i in peer_spec["files"]}
    for item in spec["files"]:
        target = plain(folder / "model" / item["path"])
        target.parent.mkdir(parents=True, exist_ok=True)
        peer_name = peers.get((item["sha256"], item["size"]))
        try:
            peer = plain(peer_folder / "model" / peer_name) if peer_name else None
        except (ProtocolError, OSError):
            # A broken or redirected optional peer cannot supply assets.
            peer = None
        present = target.is_file() and target.stat().st_size == item["size"]
        shareable = peer is not None and peer.is_file() and peer.stat().st_size == item["size"]
        # The native runtime lease serializes setup. Always unlink an abandoned
        # stage before writing: it could itself be a hard link from a canceled run.
        stage = plain(target.with_suffix(target.suffix + ".download"))
        stage.unlink(missing_ok=True)
        if present and digest(target) == item["sha256"]:
            if not shareable or target.samefile(peer):
                continue
        else:
            present = False
        try:
            if shareable:
                try:
                    os.link(peer, stage)
                except OSError:
                    if present:
                        continue
                    with peer.open("rb") as source, stage.open("xb") as dest:
                        shutil.copyfileobj(source, dest, 1024 * 1024)
                if digest(stage) == item["sha256"]:
                    stage.replace(target)
                    continue
                stage.unlink()
            if present:
                continue
            count, fingerprint = 0, hashlib.sha256()
            with urllib.request.urlopen(item["url"], timeout=60) as response, stage.open("xb") as output:
                while block := response.read(1024 * 1024):
                    count += len(block)
                    if count > item["size"]:
                        raise ProtocolError("Model download exceeded its pinned size.")
                    fingerprint.update(block)
                    output.write(block)
                output.flush()
                os.fsync(output.fileno())
            if count != item["size"] or fingerprint.hexdigest() != item["sha256"]:
                raise ProtocolError("Model download failed its pinned checksum.")
            stage.replace(target)
        finally:
            stage.unlink(missing_ok=True)
    verify_model(folder, spec)


def setup(root):
    if os.name != "nt" or sys.version_info[:2] != (3, 13):
        raise ProtocolError("Cloning setup needs 64-bit Python 3.13 on Windows.")
    if sys.maxsize <= 2**32:
        raise ProtocolError("Cloning needs 64-bit Python.")
    root.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(root).free < 12 * 1024**3:
        raise ProtocolError("Cloning setup requires at least 12 GiB free disk space.")
    ready = root / "ready.json"
    ready.unlink(missing_ok=True)
    env = plain(root / "env")
    venv.EnvBuilder(with_pip=True).create(env)
    python = env / "Scripts/python.exe"
    requirements = Path(__file__).with_name("voice-clone-requirements-windows-cpu.txt")
    # No system interpreter mutation, source builds, extra indexes from user config,
    # unpinned dependencies or implicit updates. Hashes cover the complete lock.
    child_env = dict(os.environ, PIP_CONFIG_FILE=os.devnull, PIP_DISABLE_PIP_VERSION_CHECK="1")
    subprocess.run([str(python), "-I", "-m", "pip", "--isolated", "install", "--require-hashes",
                    "--only-binary=:all:", "--no-cache-dir", "--index-url", "https://pypi.org/simple",
                    "--extra-index-url", "https://download.pytorch.org/whl/cpu", "-r", str(requirements)],
                   env=child_env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    spec = manifest()
    design_spec = json.loads(Path(__file__).with_name("voice-design-model.json").read_text(encoding="utf-8"))
    install_model(root, spec, root / "voice-design", design_spec)
    licenses = root / "licenses"
    licenses.mkdir(exist_ok=True)
    for name in ("voice-clone-licenses.md", "voice-clone-Apache-2.0.txt"):
        shutil.copyfile(Path(__file__).with_name(name), licenses / name)
    subprocess.run([str(python), "-I", str(Path(__file__).absolute()), "--check-imports"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    write_json(ready, {"version": 1, "id": spec["id"], "revision": spec["revision"],
                       "requirementsSha256": digest(requirements), "createdAt": int(time.time() * 1000)})
    return {"success": True, "ready": True}


def unprotect(path):
    import ctypes
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    raw = path.read_bytes()
    if not 1 <= len(raw) <= 8 * 1024 * 1024:
        raise ProtocolError("Invalid protected voice reference.")
    buf = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
    source, output = Blob(len(raw), buf), Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    crypt.CryptUnprotectData.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                                        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    if not crypt.CryptUnprotectData(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise ProtocolError("Voice reference cannot be decrypted by this Windows user.")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    try:
        return json.loads(ctypes.string_at(output.data, output.size))
    finally:
        ctypes.memset(output.data, 0, output.size)
        kernel.LocalFree(output.data)


def verify_reference_fields(ref, expected):
    # Support old local requests as well as content-addressed permission records.
    for key in ("id", "sha256", "label", "rights", "scope", "createdAt", "start", "duration", "sampleRate", "origin"):
        if ref.get(key) != expected.get(key):
            raise ProtocolError("The selected reference or permission record changed.")
    evidence = ref.get("evidence")
    if not isinstance(evidence, str) or not evidence.strip() or expected.get("evidence") not in (
            evidence, "sha256:" + hashlib.sha256(evidence.encode("utf-8")).hexdigest()):
        raise ProtocolError("The selected reference or permission record changed.")


def reference_prompt(ref, expected):
    """Private words are read only from DPAPI, never from an unprotected job."""
    transcript = ref.get("transcript")
    if ref.get("version") not in (1, 2) or (ref["version"] == 2) != (transcript is not None):
        raise ProtocolError("Invalid protected reference version.")
    if transcript is None:
        if expected.get("transcript") is not None:
            raise ProtocolError("The protected reference transcript changed.")
        return {"x_vector_only_mode": True}, "qwen-default-seed42-max250-v1"
    if not isinstance(transcript, dict):
        raise ProtocolError("Invalid protected transcript.")
    words, revision = transcript.get("text"), transcript.get("revision")
    language = transcript.get("language")
    if (transcript.get("version") != 1 or language not in ("en", "hi", "bn")
            or type(revision) is not int or not 1 <= revision <= 1000000000
            or not isinstance(words, str) or len(words) > 1000
            or words != words.replace("\r\n", "\n").replace("\r", "\n").strip()
            or any(ord(c) < 32 and c not in "\n\t" for c in words)):
        raise ProtocolError("Invalid protected transcript controls.")
    fingerprint = hashlib.sha256(words.encode("utf-8")).hexdigest() if words else ""
    metadata = {"version": 1, "revision": revision, "language": language, "sha256": fingerprint}
    if transcript.get("sha256") != fingerprint or expected.get("transcript") != metadata:
        raise ProtocolError("The protected reference transcript changed.")
    return ({"x_vector_only_mode": False, "ref_text": words}, "qwen-reference-text-seed42-max250-v1") if words and language == "en" else ({"x_vector_only_mode": True}, "qwen-default-seed42-max250-v1")


class ModelSession:
    """One bounded batch or isolated cue. Nothing from the prompt is serialized."""

    def __init__(self):
        self.model = None
        self.spec = None
        self.verified_files = None
        self.initial_rng = None
        self.prompt_key = None
        self.prompt = None
        self.prompt_rng = None

    def load(self, root, spec):
        if self.model is not None:
            if spec != self.spec:
                raise ProtocolError("The pinned model manifest changed during the batch.")
            return
        torch, Qwen3TTSModel = import_offline_runtime()
        torch.set_num_threads(4)
        torch.set_num_interop_threads(1)
        torch.manual_seed(42)
        model = Qwen3TTSModel.from_pretrained(str(root / "model"), device_map="cpu", dtype=torch.float32,
                                             attn_implementation="sdpa", local_files_only=True, trust_remote_code=False)
        model.model.eval()
        # The upstream waveform API drops termination information before decoding.
        original_generate = model.model.talker.generate
        def checked_generate(*args, **kwargs):
            generated = original_generate(*args, **kwargs)
            if not ended_with_eos(generated, model.model.config.talker_config.codec_eos_token_id):
                raise ProtocolError("Cloning reached its generation cap without end-of-speech. No audio was published; shorten the cue or choose a cleaner permitted reference.")
            return generated
        model.model.talker.generate = checked_generate
        self.model, self.spec, self.initial_rng = model, spec, torch.get_rng_state()

    def generate(self, text, language, ref_audio, prompt, key):
        import torch
        # Reproduce a fresh seed-42 load even if the previous cue consumed random tokens.
        with torch.inference_mode():
            if key != self.prompt_key:
                self.prompt = None
                torch.set_rng_state(self.initial_rng)
                self.prompt = self.model.create_voice_clone_prompt(ref_audio=ref_audio, **prompt)
                self.prompt_key, self.prompt_rng = key, torch.get_rng_state()
            torch.set_rng_state(self.prompt_rng)
            return self.model.generate_voice_clone(text=text, language=language, voice_clone_prompt=self.prompt, max_new_tokens=250)


def generate(root, request, target, reference, session=None):
    began = time.monotonic()
    session = session if session is not None else ModelSession()
    language = requested_language(request)
    spec = manifest()
    ready = json.loads(plain(root / "ready.json").read_text(encoding="utf-8"))
    if ready.get("id") != spec["id"] or ready.get("revision") != spec["revision"] or ready.get("requirementsSha256") != digest(Path(__file__).with_name("voice-clone-requirements-windows-cpu.txt")):
        raise ProtocolError("Cloning runtime identity changed. Run explicit setup again.")
    session.verified_files = verify_for_inference(root, spec, session.verified_files)
    text = spoken_text(request)
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 160 or request.get("rate") != 1:
        raise ProtocolError("Cloning needs a saved cue of 1–160 characters at normal rate.")
    ref = unprotect(plain(reference))
    expected = request["clone"]
    verify_reference_fields(ref, expected)
    prompt, policy = reference_prompt(ref, expected)
    import base64
    raw = base64.b64decode(ref["audio"], validate=True)
    if hashlib.sha256(raw).hexdigest() != expected["sha256"]:
        raise ProtocolError("The owned voice reference changed.")
    import numpy as np
    import soundfile as sf
    audio, sr = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    if sr != expected["sampleRate"] or not 3 <= len(audio) / sr <= 15 or audio.shape[1] != 1 or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .001:
        raise ProtocolError("Reference audio no longer meets the bounded speech requirements.")
    # Authentication above runs on every cue, even on a warm hit. The key includes
    # all checked permission, origin, reference and transcript revision fields.
    key = hashlib.sha256(json.dumps(expected, sort_keys=True).encode()).digest()
    reused_model, reused_prompt = session.model is not None, session.prompt_key == key
    session.load(root, spec)
    requested_language(request, session.model.get_supported_languages() or [])
    wavs, rate = session.generate(text.strip(), language, (audio[:, 0], sr), prompt, key)
    result = np.asarray(wavs[0])
    if rate != 24000 or result.ndim != 1 or not 0 < len(result) < rate * 20 or not np.isfinite(result).all() or np.max(np.abs(result)) < .000001:
        raise ProtocolError("Cloning returned invalid audio or reached the 20-second bound; shorten the cue.")
    # This is a private request staging file; native code validates it before publication.
    with target.open("xb") as f:
        sf.write(f, result, rate, format="WAV", subtype="PCM_24")
        f.flush()
        os.fsync(f.fileno())
    return {"success": True, "seconds": time.monotonic() - began, "sampleRate": rate, "frames": len(result),
            "endOfSpeech": True, "generationPolicy": policy, "language": language,
            "reusedModel": reused_model, "reusedPrompt": reused_prompt}


LANGUAGES = ("English", "Chinese", "Japanese", "Korean", "German", "French",
             "Russian", "Portuguese", "Spanish", "Italian")


def spoken_text(request, limit=160):
    text = request.get("text")
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= limit:
        raise ProtocolError(f"Cloning needs a saved cue of 1-{limit} characters.")
    script = request.get("script")
    if script is None:
        return text
    if (not isinstance(script, dict) or type(script.get("version")) is not int or script["version"] != 1
            or "phoneme" in script or "wordCues" in script or script.get("emphasis") != "none" or type(script.get("pauseMs")) is not int or script["pauseMs"] != 0
            or not isinstance(script.get("substitutions"), list) or len(script["substitutions"]) > 64):
        raise ProtocolError("Unsupported cloning speech delivery controls.")
    entries, keys = [], set()
    for entry in script["substitutions"]:
        if not isinstance(entry, dict):
            raise ProtocolError("Invalid cloning pronunciation entry.")
        source, target = entry.get("from"), entry.get("to")
        for value, maximum in [(source, 80), (target, 120)]:
            if not isinstance(value, str) or not 1 <= len(value) <= maximum or value != value.strip() or any(ord(c) < 32 or c in "<>" for c in value):
                raise ProtocolError("Invalid cloning pronunciation entry.")
        occurrence = entry.get("occurrence", 0)
        if "occurrence" in entry and (type(occurrence) is not int or not 1 <= occurrence <= 1000):
            raise ProtocolError("Invalid pronunciation occurrence.")
        if (source, occurrence) in keys:
            raise ProtocolError("Duplicate cloning pronunciation entry.")
        keys.add((source, occurrence))
        entries.append((source, target, occurrence))
    entries.sort(key=lambda e: -len(e[0]))
    spoken, cursor, counts = "", 0, {}
    while cursor < len(text):
        entry = next((e for e in entries if text.startswith(e[0], cursor)), None)
        if entry:
            source = entry[0]
            counts[source] = counts.get(source, 0) + 1
            default = next((e[1] for e in entries if e[0] == source and not e[2]), source)
            spoken += next((e[1] for e in entries if e[0] == source and e[2] == counts[source]), default)
            cursor += len(source)
        else:
            spoken += text[cursor]
            cursor += 1
        if len(spoken) > limit:
            raise ProtocolError(f"Expanded cloning speech exceeds {limit} characters.")
    if spoken != script.get("spokenText"):
        raise ProtocolError("The cloning spoken preview changed.")
    return spoken


def requested_language(request, supported=None):
    language = request.get("language")
    if language not in LANGUAGES:
        raise ProtocolError("Choose a supported cloning output language explicitly.")
    if supported is not None and language.lower() not in supported:
        raise ProtocolError("The installed cloning model does not support the requested output language.")
    return language


def ended_with_eos(generated, eos):
    sequences = getattr(generated, "sequences", None)
    return sequences is not None and len(sequences.shape) == 2 and sequences.shape[0] == 1 and sequences.shape[1] > 0 and int(sequences[0, -1]) == eos


def worker_error(error):
    # Provider/tokenizer errors can contain private prompt text. Only our own
    # fixed protocol messages may leave this process.
    return str(error) if isinstance(error, ProtocolError) else "Local cloning setup/inference failed (" + type(error).__name__ + "). Check runtime requirements and retry explicitly."


def windows_low_memory():
    """Read the current Windows low-physical-memory notification without blocking a cue."""
    if os.name != "nt":
        return False
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateMemoryResourceNotification
    create.argtypes, create.restype = [ctypes.c_int], wintypes.HANDLE
    query = kernel.QueryMemoryResourceNotification
    query.argtypes, query.restype = [wintypes.HANDLE, ctypes.POINTER(wintypes.BOOL)], wintypes.BOOL
    close = kernel.CloseHandle
    close.argtypes, close.restype = [wintypes.HANDLE], wintypes.BOOL
    handle = create(0)  # LowMemoryResourceNotification
    if not handle:
        return False
    try:
        state = wintypes.BOOL()
        return bool(query(handle, ctypes.byref(state)) and state.value)
    finally:
        close(handle)


def check_warm_batch_memory():
    if windows_low_memory():
        raise ProtocolError("Windows reported low available memory. The speech worker stopped before this cue. Free memory and retry the cue.")


def serve_batch(root, project):
    project = plain(project)
    session = ModelSession()
    seen = set()
    # The native owner sends only a request ID after capturing its validated job.
    # Its kill-on-close Job object covers parent exit, timeout and user cancellation.
    for index in range(16):
        idle = threading.Timer(60, os._exit, args=(0,))
        idle.daemon = True
        idle.start()
        try:
            line = sys.stdin.buffer.readline(64)
        finally:
            idle.cancel()
            idle.join()
        if not line:
            return 0
        key = line.decode("ascii").strip()
        if not re.fullmatch(r"[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", key) or key in seen:
            raise ProtocolError("Invalid batch request identity.")
        seen.add(key)
        folder = plain(project / key)
        report = plain(folder / "clone-result.json")
        try:
            if index:
                check_warm_batch_memory()
            capture = plain(folder / "clone-input.json")
            if not 0 < capture.stat().st_size <= 131072:
                raise ProtocolError("Invalid captured cloning request.")
            request = json.loads(capture.read_text(encoding="utf-8-sig"))
            ref_id = request["clone"]["id"]
            if (request.get("projectId") != project.name or request.get("requestId") != key
                    or request.get("provider") != "qwen3-local" or not re.fullmatch(r"[0-9a-f]{32}", ref_id)):
                raise ProtocolError("The captured request does not belong to this batch project.")
            ref = plain(root.parent / "references" / (ref_id + ".voice"))
            reply = generate(root, request, plain(folder / "clone-output.wav"), ref, session)
            write_json(report, {**reply, "requestId": key})
        except Exception as error:
            write_json(report, {"success": False, "requestId": key, "error": worker_error(error)})
            return 1
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path)
    parser.add_argument("--result", type=Path)
    parser.add_argument("--request", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--setup", action="store_true")
    parser.add_argument("--batch-project", type=Path)
    parser.add_argument("--check-imports", action="store_true")
    args = parser.parse_args()
    try:
        if args.check_imports:
            from qwen_tts import Qwen3TTSModel
            return 0
        root = plain(args.root)
        if args.batch_project:
            return serve_batch(root, args.batch_project)
        elif args.setup:
            result = setup(root)
        else:
            request = json.loads(plain(args.request).read_text(encoding="utf-8"))
            result = generate(root, request, plain(args.output), plain(args.reference))
        write_json(args.result, result)
        return 0
    except Exception as error:
        # Do not copy arbitrary provider exceptions/paths/reference text into logs.
        result = {"success": False, "error": worker_error(error)}
        if args.result:
            write_json(args.result, result)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

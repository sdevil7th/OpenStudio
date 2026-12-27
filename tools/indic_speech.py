"""Private Indian own-voice speech worker. The setup command alone may fetch assets."""
import argparse
import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import threading
import time

# Isolated (-I) Python intentionally excludes the entry script's directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

from voice_clone import (read_private_reference, verify_reference_fields, ProtocolError, check_warm_batch_memory,
                         disable_hub_login, plain, reference_prompt, spoken_text, unprotect, worker_error, write_json)
from indic_speech_install import setup, spec_for, verify
import indic_speech_engines as engines

UUID = re.compile(r"[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")



def private_process():
    """Fail closed on network access from imported third-party inference code."""
    disable_hub_login(os.environ)
    import socket
    def audit(event, args):
        if event == "socket.getaddrinfo" or (event in ("socket.connect", "socket.sendto")
                and args[0].family in (socket.AF_INET, socket.AF_INET6)):
            raise ProtocolError("A speech dependency attempted network access during offline generation.")
    sys.addaudithook(audit)
    engines.offline()


def authorized_reference(reference, expected, provider, *, conditioned_key=None):
    if not isinstance(expected, dict) or not re.fullmatch(r"[0-9a-f]{32}", expected.get("id", "")):
        raise ProtocolError("Choose an enrolled voice reference.")
    if isinstance(reference, dict) and os.name != "nt":
        ref = reference
    else:
        if reference.name != expected["id"] + ".voice" or not 0 < reference.stat().st_size <= 8 * 1024**2:
            raise ProtocolError("The selected protected reference changed.")
        ref = unprotect(plain(reference))
    verify_reference_fields(ref, expected)
    reference_prompt(ref, expected)
    words = (ref.get("transcript") or {}).get("text", "")
    if provider == "indicf5-local" and not words:
        raise ProtocolError("IndicF5 requires the exact spoken words saved with the reference.")
    raw = base64.b64decode(ref["audio"], validate=True)
    if hashlib.sha256(raw).hexdigest() != expected["sha256"]:
        raise ProtocolError("The owned voice reference changed.")
    # Always decrypt and revalidate the current audio, permission record and
    # transcript. Only the PCM decode is redundant once those exact bytes
    # have passed validation and the engine still holds that condition.
    key = hashlib.sha256(json.dumps(expected, sort_keys=True).encode("utf-8")).digest()
    if conditioned_key == key:
        return key, None
    import numpy as np
    import soundfile as sf
    audio, rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    if (rate != expected["sampleRate"] or audio.shape[1] != 1 or not 3 <= len(audio) / rate <= 15
            or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .001):
        raise ProtocolError("The enrolled reference no longer meets the bounded speech requirements.")
    return key, (raw, audio[:, 0], rate, words)


def capture(path):
    if not 0 < plain(path).stat().st_size <= 131072:
        raise ProtocolError("Invalid captured speech request.")
    return json.loads(path.read_text(encoding="utf-8-sig"))


def render_seed(request):
    seed = request.get("seed", 42)
    if type(seed) is not int or not 0 <= seed < 2**31:
        raise ProtocolError("Invalid speech variation seed.")
    return seed


def measured_peak(samples):
    """4x oversampled estimate, including source sample peaks and both edges."""
    import numpy as np
    from scipy.signal import resample_poly
    return max(float(np.max(np.abs(samples))), float(np.max(np.abs(resample_poly(samples, 4, 1)))))


def encode_take(wav, rate):
    import math
    import soundfile as sf
    peak = measured_peak(wav)
    if not math.isfinite(peak):
        raise ProtocolError("Invalid speech peak.")
    # Attenuate only where PCM conversion could clip. Leave quieter performances alone.
    gain = 10**(-1 / 20) / peak if peak >= 1 else 1.
    output = io.BytesIO()
    sf.write(output, wav * gain, rate, format="WAV", subtype="PCM_24")
    output.seek(0)
    decoded, _ = sf.read(output, dtype="float32")
    after = measured_peak(decoded)
    if not math.isfinite(after) or after >= 1 or after < .000001:
        raise ProtocolError("The encoded voice failed peak validation.")
    return output.getvalue(), 20 * math.log10(gain), after


class Session:
    def __init__(self, root, provider):
        self.root, self.provider = root, provider
        self.engine = self.identity = self.key = self.device = None
        self.spec = spec_for(provider)
        self.verified_receipt = None

    def load(self, *, setup_probe=False):
        ready, self.identity = verify(self.root, self.provider, self.identity, self.verified_receipt)
        if setup_probe and os.name == "posix":
            # Verification is the only operation allowed to use the receipt
            # channel. Detach it before importing the installed model code.
            with open(os.devnull, "rb") as empty:
                os.dup2(empty.fileno(), 0, inheritable=False)
        if self.engine is None:
            self.device = ready["device"]
            self.engine = engines.load(self.provider, self.root / "model", self.device)
        elif self.device != ready["device"]:
            raise ProtocolError("The selected speech device changed during this batch.")

    def render(self, request, reference, output):
        began = time.monotonic()
        language = request.get("language")
        if (request.get("modelRevision") != self.spec["revision"] or request.get("provider") != self.provider
                or not UUID.fullmatch(request.get("requestId", ""))):
            raise ProtocolError("The captured speech provider, revision or request identity changed.")
        if language not in self.spec["languages"]:
            raise ProtocolError("The selected speech pack does not support this output language.")
        text = spoken_text(request, limit=500).strip()
        if not text or len(text) > 500 or request.get("rate") != 1:
            raise ProtocolError("Indian speech requires 1-500 characters at normal speed.")
        seed = render_seed(request)
        key, prompt = authorized_reference(reference, request["clone"], self.provider,
                                           conditioned_key=self.key if self.engine is not None else None)
        reused_model, reused_prompt = self.engine is not None, prompt is None
        self.load()
        import torch
        with torch.inference_mode():
            torch.manual_seed(42)
            if not reused_prompt:
                self.key = None
                self.engine.condition(*prompt)
                self.key = key
            torch.manual_seed(seed)
            policy = self.spec["policy"]
            if (self.provider == "indicf5-local" and language == "Hindi"
                    and request["clone"]["transcript"]["language"] == "en"):
                wav, rate = self.engine.generate(text, english_to_hindi=True)
                if self.engine.duration_divisor > 1:
                    policy = "indicf5-reference-text-hi-v2"
            else:
                wav, rate = self.engine.generate(text)
                if self.provider == "banglabox-local":
                    # The installed pack and weights are unchanged. The host
                    # now keeps quiet onsets and tails instead of RMS gating.
                    policy = "banglabox-reference-audio-v2"
        import numpy as np
        wav = np.asarray(wav, dtype=np.float32)
        if (rate != 24000 or wav.ndim != 1 or not 0 < len(wav) <= rate * 60
                or not np.isfinite(wav).all() or np.max(np.abs(wav)) < .000001):
            raise ProtocolError("Indian speech returned invalid audio or exceeded 60 seconds. Shorten the cue.")
        # Very short IndicF5 cues can return only the noise floor. Never boost
        # this to speech level or silently switch seeds on a reproducible take.
        if (self.provider == "indicf5-local" and language == "Hindi"
                and np.max(np.abs(wav)) < .001 and np.mean(np.square(wav)) < 1e-8):
            raise ProtocolError("The Hindi take was nearly silent. Try a new take or include more words in this line.")
        pcm, gain, peak = encode_take(wav, rate)
        with plain(output).open("xb") as stream:
            stream.write(pcm)
            stream.flush()
            os.fsync(stream.fileno())
        cuda = self.device == "cuda"
        return {"success": True, "completed": True, "requestId": request["requestId"], "provider": self.provider,
                "modelRevision": self.spec["revision"], "generationPolicy": policy, "language": language,
                "frames": len(wav), "sampleRate": rate, "seconds": time.monotonic() - began, "device": self.device,
                "seed": seed, "gainDb": gain, "peak4x": peak,
                "reusedModel": reused_model, "reusedPrompt": reused_prompt,
                "peakGpuAllocatedBytes": torch.cuda.max_memory_allocated() if cuda else None,
                "peakGpuReservedBytes": torch.cuda.max_memory_reserved() if cuda else None}


def serve(session, project, vault=None):
    project = plain(project)
    seen = set()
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
            break
        key = line.decode("ascii").strip()
        if not UUID.fullmatch(key) or key in seen:
            raise ProtocolError("Invalid batch request identity.")
        seen.add(key)
        folder = plain(project / key)
        report = plain(folder / "clone-result.json")
        try:
            if index:
                check_warm_batch_memory()
            req = capture(folder / "clone-input.json")
            ref_id = req["clone"]["id"]
            if req.get("projectId") != project.name or req.get("requestId") != key or not re.fullmatch(r"[0-9a-f]{32}", ref_id):
                raise ProtocolError("The captured request does not belong to this batch project.")
            if os.name == "nt":
                ref = plain((vault or session.root.parent / "references") / (ref_id + ".voice"))
            else:
                frame = read_private_reference(sys.stdin.buffer)
                if not isinstance(frame.get("reference"), dict) or not re.fullmatch("[a-f0-9]{64}", frame.get("receipt", "")):
                    raise ProtocolError("Missing authenticated speech inventory.")
                ref, session.verified_receipt = frame["reference"], frame["receipt"]
            write_json(report, session.render(req, ref, folder / "clone-output.wav"))
        except Exception as error:
            write_json(report, {"success": False, "error": worker_error(error), "requestId": key})
            return 1
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider", required=True, choices=("indicf5-local", "banglabox-local"))
    parser.add_argument("--root", required=True, type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--setup", action="store_true")
    action.add_argument("--probe", action="store_true")
    action.add_argument("--batch-project", type=Path)
    action.add_argument("--request", type=Path)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    for name in ("source", "reference", "output", "result", "vault"):
        parser.add_argument("--" + name, type=Path)
    args = parser.parse_args()
    try:
        root = plain(args.root)
        # Upstream text normalization, progress bars and inference diagnostics may echo private words.
        with open(os.devnull, "w", encoding="utf-8") as quiet, contextlib.redirect_stdout(quiet), contextlib.redirect_stderr(quiet):
            if args.setup:
                result = setup(root, args.provider, args.source, args.device)
            else:
                private_process()
                session = Session(root, args.provider)
                vault = plain(args.vault) if args.vault else root.parent / "references"
                if vault.name != "references":
                    raise ProtocolError("Invalid voice vault directory.")
                if args.batch_project:
                    return serve(session, args.batch_project, vault)
                if args.probe:
                    session.load(setup_probe=True)
                    result = {"success": True}
                else:
                    if os.name != "nt":
                        raise ProtocolError("Use the native private reference channel for local speech.")
                    req = capture(args.request)
                    ref_id = req["clone"]["id"]
                    if (not re.fullmatch(r"[0-9a-f]{32}", ref_id)
                            or plain(args.reference) != plain(vault / (ref_id + ".voice"))):
                        raise ProtocolError("The selected voice reference is outside this user's vault.")
                    result = session.render(req, args.reference, args.output)
        write_json(args.result, result)
        return 0
    except Exception as error:
        if args.result is not None:
            result = {"success": False, "error": worker_error(error)}
            # Setup has no voice or script. Identify dependency failures using only
            # Python identifiers, without emitting library messages or local paths.
            if args.probe and isinstance(error, ImportError):
                detail = {"module": error.name}
                match = re.match(r"cannot import name '([A-Za-z_]\w*)'", str(error))
                if match:
                    detail["symbol"] = match.group(1)
                frame = error.__traceback__
                while frame:
                    detail["caller"] = frame.tb_frame.f_globals.get("__name__")
                    frame = frame.tb_next
                result["probeImport"] = {k: v for k, v in detail.items()
                                         if isinstance(v, str) and re.fullmatch(r"[A-Za-z_]\w*(?:\.\w+)*", v)
                                         and len(v) <= 120}
            write_json(args.result, result)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

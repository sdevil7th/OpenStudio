"""OpenStudio bridge to the local ACE Music V1 Flash service.

The service owns the models, settings and song library. Send exactly one song
request, never replay a failed POST, and only stop the session created here.
API: https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/docs/API.md
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import re
import select
import struct
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

RATE = 48_000
MAX_FRAMES = RATE * 600
PREVIEW_FRAMES = RATE * 10
EARLY_PREVIEW = RATE * 4
# v0.3.0 formats both headings before truncating the language-model input.
# Keep room for them so the last lyric cannot be quietly dropped.
MAX_TEXT = 4096 - len("# Caption\n\n\n# Lyric\n\n")
WAVE_HEADER = struct.Struct("<4sI4s4sIHHIIHH4sI")
POLL_SECONDS = 0.4
TIME_LIMIT = 2 * 60 * 60
# A staged runtime defers stops while swapping model weights. On the 16 GB
# Windows test GPU the first load alone took 40 s. Allow two minutes, with
# time for transport and client cleanup before the native watchdog fires.
STOP_TIMEOUT = 120.0
LANGUAGES = "en zh ja ko es pt fr de ru it th vi id sv pl ms uk ro tl hu tr da cs hi nl sr af bg no el".split()


class FlashError(Exception):
    """Only local, prompt-free messages may cross the process boundary."""


class Blocked(FlashError):
    """The service responded but is not ready to accept a Flash job."""


class Loading(Blocked):
    """The local model is starting and the editor can recheck automatically."""


class Offline(FlashError):
    """The identity endpoint refused the initial loopback connection."""


class Cancelled(FlashError):
    pass


class Ended(FlashError):
    """The service already stopped, completed or paused this session."""


def emit(**fields):
    print(json.dumps(fields, allow_nan=False), flush=True)


def object_from_json(data):
    try:
        result = json.loads(data.decode("utf-8-sig"))
    except (ValueError, RecursionError) as exc:
        raise FlashError("Could not read the Flash request or service reply.") from exc
    if not isinstance(result, dict):
        raise FlashError("Expected a JSON object from the Flash adapter.")
    return result


def options(request):
    workflow = request.get("workflow")
    params = request.get("params")
    if workflow not in ("text-to-music", "lyrics-style") or not isinstance(params, dict):
        raise FlashError("Choose Instrumental or Lyrics + Style for Flash.")

    def text(key):
        value = params.get(key, "")
        if not isinstance(value, str) or "\0" in value:
            raise FlashError("A Flash text field is invalid.")
        return value.strip()

    def number(key, default, low, high, *, whole=False):
        value = params.get(key, default)
        if (type(value) not in (int, float) or not low <= value <= high
                or (whole and int(value) != value)):
            raise FlashError(f"Check the Flash {key} value.")
        return int(value) if whole else value

    caption = text("prompt")
    lyrics = text("lyrics") if workflow == "lyrics-style" else ""
    if not caption or (workflow == "lyrics-style" and not lyrics):
        raise FlashError("Enter a song description and add lyrics for a vocal song.")
    if len(caption) + len(lyrics) > MAX_TEXT:
        raise FlashError(f"Shorten the description and lyrics to {MAX_TEXT:,} characters combined.")
    abc = params.get("abc", False)
    if type(abc) is not bool:
        raise FlashError("Check the Flash score setting.")
    out = {"caption": caption, "lyrics": lyrics, "duration": number("duration", None, 1, 600),
           "seed": number("seed", -1, -1, 2147483647, whole=True), "abc": abc}
    language = text("language") if lyrics else ""
    if language not in ("", "auto"):
        if language not in LANGUAGES:
            raise FlashError("Select a supported Flash vocal language or Auto.")
        out["language"] = language
    score = text("score")
    if score:
        header = re.search(r"(?m)^K:[ \t]*\S[^\n]*\n", score)
        # The upstream parser retains only a prefix through the last bar.
        body = re.sub(r'(?m)^[ \t]*[A-Za-z]:.*$|"[^"\n]*"|%[^\n]*', "", score[header.end():]) if header else ""
        if not re.search("[A-Ga-gzZ]", body) or not body.rstrip().endswith(("|", "|]", "|:")):
            raise FlashError("The ABC score needs a K: header and at least one complete bar.")
        out.update(score=score, abc=True, score_semitones=number("scoreSemitones", 0, -12, 12, whole=True))
    else:
        bpm = number("bpm", 0, 0, 240)
        key = text("keyscale")
        meter = text("timesignature")
        if bpm:
            if bpm < 40:
                raise FlashError("Choose Auto or a tempo from 40 to 240 BPM.")
            out["bpm"] = bpm
        if key not in ("", "auto"):
            if not re.fullmatch(r"[A-G][#b♭]? (major|minor)", key):
                raise FlashError("Check the Flash key.")
            out["keyscale"] = key
        if meter not in ("", "auto"):
            if not re.fullmatch(r"[2-7]/4", meter):
                raise FlashError("Check the Flash meter.")
            out["timesignature"] = int(meter[0])
    return out


def local_port():
    value = os.environ.get("OPENSTUDIO_ACE_MUSIC_PORT", "23765")
    if not re.fullmatch("[0-9]{5}", value) or not 23765 <= int(value) <= 23784:
        raise FlashError("Set OPENSTUDIO_ACE_MUSIC_PORT to a port from 23765 to 23784.")
    return int(value)


class LocalService:
    def __init__(self, port):
        self.port = port

    def transfer(self, path, write, limit, payload=None, timeout=2.0, cancel=None):
        # A literal loopback address and direct HTTPConnection avoid proxy
        # settings and redirects. Nothing in the project selects a host or port.
        body = None
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False,
                              separators=(",", ":")).encode("utf-8")
            # The pinned service uses a decimal 64,000-byte JSON body cap.
            if len(body) > 64_000:
                raise FlashError("The request is too large. Shorten the ABC score or lyrics.")
        # WinSock can take just over 2 seconds to report a refused local
        # connection. Allow that refusal to be distinguished from a busy
        # or unresponsive service without extending the song timeout.
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=min(timeout, 3.5 if path == "/identity" else 2.0))
        deadline = time.monotonic() + timeout
        try:
            conn.request("GET" if body is None else "POST", "/api" + path,
                         body=body, headers={"Content-Type": "application/json"})
            # The service encodes the full WAV before sending any headers.
            # Keep the longer initial wait cancellable, and retain a short
            # timeout for reads once local transmission starts.
            while cancel is not None and not select.select([conn.sock], [], [], 0.1)[0]:
                if cancel.exists():
                    raise Cancelled("Flash generation cancelled.")
                if time.monotonic() > deadline:
                    raise FlashError("Local ACE Music took too long to prepare the audio.")
            with conn.getresponse() as response:
                if response.status not in (200, 201, 202):
                    if response.status == 503:
                        raise Loading("ACE Music is loading. Wait for Flash to finish loading.")
                    if path == "/sessions" and response.status == 400:
                        raise FlashError("ACE Music rejected the song. Check the lyrics, score and settings.")
                    raise FlashError(f"Local ACE Music returned HTTP {response.status}. Check its status and try again.")
                expected = response.length
                if expected is not None and expected > limit:
                    raise FlashError("The local ACE Music response is too large.")
                count = 0
                while True:
                    if cancel is not None and cancel.exists():
                        raise Cancelled("Flash generation cancelled.")
                    if time.monotonic() > deadline:
                        raise FlashError("Local ACE Music took too long to respond.")
                    chunk = response.read1(min(65536, limit + 1 - count))
                    if not chunk:
                        break
                    count += len(chunk)
                    if count > limit:
                        raise FlashError("The local ACE Music response is too large.")
                    try:
                        write(chunk)
                    except OSError as exc:
                        raise FlashError("Could not save the Flash audio. Check the output drive and free space.") from exc
                if expected is not None and count != expected:
                    raise FlashError("The local ACE Music response was cut short.")
        except (OSError, http.client.HTTPException) as exc:
            if cancel is not None and cancel.exists():
                raise Cancelled("Flash generation cancelled.") from exc
            if path == "/identity" and isinstance(exc, ConnectionRefusedError):
                raise Offline(f"Start ACE Music on local port {self.port} to connect Flash.") from exc
            raise FlashError(f"Cannot reach ACE Music on local port {self.port}. Open ACE Music and check the connection.") from exc
        finally:
            conn.close()

    def json(self, path, payload=None, *, timeout=2.0):
        data = bytearray()
        self.transfer(path, data.extend, 4 * 1024 * 1024, payload, timeout=timeout)
        return object_from_json(data)

    def check(self, *, require_idle=True):
        identity = self.json("/identity", timeout=3.5)
        if identity.get("service") != "acemusic":
            raise Blocked("A different application is using the ACE Music port. Check the local service.")
        info = self.json("/info")
        launch = self.json("/launch")
        config = self.json("/service/config")
        # v0.3.0 marks alternative models explicitly. Its default Flash launch
        # omits 'model' and reports Flash's precision or DiT patch size instead.
        if any(obj.get("model", "flash") != "flash" for obj in (launch, info, config)):
            raise Blocked("Select V1 Flash in ACE Music, then recheck the connection.")
        state = info.get("readiness")
        if not isinstance(state, str):
            raise FlashError("ACE Music did not report its model status. Check the local service version.")
        if state in ("warming", "profiling"):
            raise Loading("Flash is warming up." if state == "warming" else "ACE Music is profiling the device.")
        if state != "ready":
            raise Blocked({
                "cold": "Open ACE Music and load Flash, then recheck the connection.",
                "failed": "Flash could not load. Check the model files and runtime in ACE Music.",
            }.get(state, "ACE Music is not ready. Check the local app."))
        # A managed service must stay alive while another client uses it.
        # Only admission of a new song requires an idle service.
        if require_idle and (info.get("busy") is not False or info.get("queued") or info.get("running")):
            raise Blocked("ACE Music is busy. Finish the other song, then recheck.")
        if not (any(obj.get("model") == "flash" for obj in (launch, info, config))
                or info.get("flash_precision") or info.get("dit_patch_size")):
            raise Blocked("Could not confirm the active model. Select V1 Flash in ACE Music.")

        def detail(key):
            value = info.get(key)
            return value if isinstance(value, str) and re.fullmatch(r"[\w.: -]{1,64}", value) else ""

        device = detail("audio_device") or detail("audio_backend") or detail("lm_backend") or "Local device"
        # With staged generation, /info can return null while the LM is unloaded.
        # /launch.applied describes what the service actually chose for the GPU.
        applied = launch.get("applied")
        configured = (applied.get("precision") if isinstance(applied, dict) else None) or config.get("precision")
        precision = detail("flash_precision") or (
            configured.upper() if configured in ("bf16", "fp16", "int4", "int8", "fp8", "mxfp8") else "Service default")
        hardware = launch.get("hardware")
        gpus = hardware.get("gpus") if isinstance(hardware, dict) else None
        name = gpus[0].get("name") if isinstance(gpus, list) and len(gpus) == 1 and isinstance(gpus[0], dict) else None
        physical = device
        if device != "cpu" and isinstance(name, str) and name.isprintable() and 0 < len(name) < 128:
            physical = name
        note = " · ".join(filter(None, ["Flash ready", detail("lm_backend"), detail("audio_backend"), precision]))
        return {"status": "ready", "notes": [note], "memory": [], "deviceName": physical,
                "precision": precision, "placement": device}


@contextmanager
def staged_file(target):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False, suffix=".part") as handle:
        path = Path(handle.name)
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)


def save_preview(service, base, frames, target, cancel):
    # Preserve /pcm as float32. The final export uses a different loudness
    # treatment and must be fetched independently even if preview succeeds.
    size = frames * 8
    buf = bytearray()
    service.transfer(f"{base}/pcm?start=0&end={frames}&mix=preview", buf.extend, size, cancel=cancel)
    if len(buf) != size or any(not math.isfinite(x) for (x,) in struct.iter_unpack("<f", buf)):
        raise FlashError("Flash preview samples are invalid.")
    with staged_file(target) as path:
        with path.open("wb") as output:
            output.write(WAVE_HEADER.pack(b"RIFF", size + 36, b"WAVE", b"fmt ", 16, 3,
                                          2, RATE, RATE * 8, 8, 32, b"data", size))
            output.write(buf)
        path.replace(target)


def save_export(service, base, frames, target, cancel):
    # The official WAV exporter produces a canonical PCM24 file. Preserve
    # those exact bytes and require all samples reported by the terminal event.
    size = frames * 6
    header = WAVE_HEADER.pack(b"RIFF", size + 36, b"WAVE", b"fmt ", 16, 1,
                              2, RATE, RATE * 6, 6, 24, b"data", size)
    with staged_file(target) as path:
        with path.open("wb") as output:
            service.transfer(base + "/wav", output.write, len(header) + size, timeout=45, cancel=cancel)
        with path.open("rb") as source:
            if path.stat().st_size != len(header) + size or source.read(len(header)) != header:
                raise FlashError("Flash did not return a complete stereo 48 kHz PCM24 WAV.")
        if cancel.exists():
            raise Cancelled("Flash generation cancelled.")
        path.replace(target)


STAGES = {
    "queued": "Waiting for ACE Music",
    "plan": "Planning the song",
    "abc": "Composing the score",
    "music": "Composing music",
    "first_window": "Composing the first section",
    "handoff": "Preparing audio",
    "dit": "Synthesizing audio",
    "decoder": "Decoding audio",
    "audio": "Rendering the song",
}


def stage_progress(phase, snapshot, committed):
    """A snapshot describes one window or pass, never the whole song."""
    if phase == "queued" or not isinstance(snapshot, dict):
        return phase, -1
    stage = snapshot.get("stage")
    current, total = snapshot.get("current"), snapshot.get("total")
    if not (type(current) is int and type(total) is int and 0 <= current <= total < 2**31 and total > 0):
        return phase, -1
    if stage == "dit":
        if current < total:
            return stage, current / total
        return "decoder", -1
    if stage in ("first_window", "music") and not committed and phase in ("plan", "abc", "music"):
        # In staged mode Flash keeps the completed first window until audio
        # arrives. The language model may still be writing most of the song.
        if current < total:
            return stage, current / total
        return "music", -1
    return phase, -1


def follow(service, base, duration, preview, cancel):
    until = time.monotonic() + TIME_LIMIT
    session_id = base.rsplit("/", 1)[1]
    cursor = committed = frames = 0
    preview_attempted = False
    phase = "plan"
    tokens = None
    fraction = 0.02
    last_update = None
    last_emit = 0.0
    while True:
        if cancel.exists():
            raise Cancelled("Flash generation cancelled.")
        if time.monotonic() >= until:
            raise FlashError("Flash exceeded the two-hour generation limit.")
        page = service.json(f"{base}/events?since={cursor}&progress=1")
        events, status = page.get("events"), page.get("status")
        if not isinstance(events, list) or len(events) > 256:
            raise FlashError("Flash returned an invalid event list.")
        for event in events:
            if (not isinstance(event, dict) or type(event.get("seq")) is not int
                    or not cursor < event["seq"] < 2**64 or event.get("id", session_id) != session_id):
                raise FlashError("Flash sent an invalid event sequence.")
            cursor = event["seq"]
            kind = event.get("event")
            if kind == "audio":
                end = event.get("end")
                if (event.get("sample_rate") != RATE or type(end) is not int
                        or event.get("start") != committed or not committed <= end <= MAX_FRAMES):
                    raise FlashError("Flash sent an invalid audio range.")
                committed = end
                fraction = max(fraction, min(0.95, committed / (RATE * duration)))
                phase = "audio"
            elif kind == "status" and event.get("status") == "complete":
                frames = event.get("samples")
            elif kind in ("dit", "decoder"):
                phase = "decoder"  # The dit event marks completion of a synthesis pass.
            elif kind == "abc" and phase != "abc":
                phase, tokens = "abc", None
            elif kind == "lm_progress" and event.get("stage") in ("plan", "abc", "music"):
                phase = event["stage"]
                # Absolute per-stage count, including possible stop tokens.
                # It cannot be converted to audio length or time remaining.
                tokens = event.get("tokens")
            elif ((kind == "stage_end" and event.get("stage") == "music")
                  or (kind == "stage_handoff" and event.get("stage") == "audio")):
                phase = "audio" if committed else "handoff"
        if len(events) == 256:
            continue  # Drain the cursor even if the last event page is already complete.
        if status == "complete":
            if type(frames) is not int or not 0 < frames <= MAX_FRAMES or frames != committed:
                raise Ended("Flash finished without a verified audio length.")
            return frames
        if status in ("failed", "stopped", "paused", "pausing"):
            raise Ended("Flash did not finish. Check the song in ACE Music before retrying.")
        if status not in ("created", "queued", "running"):
            raise FlashError("ACE Music returned an unknown song status.")
        active = "queued" if status in ("created", "queued") else phase
        display, phase_progress = stage_progress(active, page.get("progress"), committed)
        message = STAGES[display]
        if (display == phase and phase in ("plan", "abc", "music") and phase_progress == -1
                and type(tokens) is int and 0 < tokens < 2**31):
            message += f" · {tokens:,} {'token' if tokens == 1 else 'tokens'} so far"
        if committed:
            message += f" · {committed / RATE:.1f} s rendered"
        ready = False
        if preview and not preview_attempted and committed >= min(EARLY_PREVIEW, duration * RATE):
            preview_attempted = True
            try:
                save_preview(service, base, min(committed, PREVIEW_FRAMES), preview, cancel)
                ready = True
            except Cancelled:
                raise
            except (FlashError, OSError):
                message = "Preview unavailable. Flash is continuing the song."
        if ready or (message, phase_progress) != last_update or time.monotonic() - last_emit > 3:
            emit(state="generating", phase=display, message=message, progress=fraction,
                 phaseProgress=phase_progress, **({"previewReady": True} if ready else {}))
            last_emit, last_update = time.monotonic(), (message, phase_progress)
        time.sleep(POLL_SECONDS)


def stop_session(service, session):
    """Submit one stop for this song only and verify the acknowledgement.

    v0.3.0 may report a stop while the song is still running or queued.
    A GET can confirm a later transition without replaying the POST.
    """
    base = f"/sessions/{session}"
    deadline = time.monotonic() + STOP_TIMEOUT
    reply = service.json(base + "/stop", {}, timeout=min(2.0, STOP_TIMEOUT))
    while reply.get("id") == session:
        status = reply.get("status")
        if status in ("stopped", "complete", "failed"):
            return status
        if status not in ("created", "queued", "running", "pausing", "paused"):
            break
        time.sleep(min(POLL_SECONDS, max(0, deadline - time.monotonic())))
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        reply = service.json(base, timeout=min(2.0, remaining))
    raise FlashError("ACE Music did not confirm a terminal state for the requested song.")


def generate(service, request, output, cancel, preview):
    if cancel.exists():
        raise Cancelled("Flash generation cancelled.")
    with request.open("rb") as file:
        raw = file.read(256 * 1024 + 1)
    if len(raw) > 256 * 1024:
        raise FlashError("The Flash request is too large.")
    payload = options(object_from_json(raw))
    emit(state="generating", phase="checking", progress=0.01, phaseProgress=-1,
         message="Checking the local Flash service")
    report = service.check()
    if cancel.exists():
        raise Cancelled("Flash generation cancelled.")
    song = service.json("/sessions", payload)
    session = song.get("id")
    if (not isinstance(session, str) or not re.fullmatch(r"[0-9a-f]{32}", session)
            or song.get("batch", [session]) != [session]):
        raise FlashError("ACE Music did not return a valid song ID.")
    base = f"/sessions/{session}"
    try:
        normalized = song.get("options")
        if not isinstance(normalized, dict) or normalized.get("model", "flash") != "flash":
            raise FlashError("The active ACE Music model changed. Select Flash and retry.")
        frames = follow(service, base, payload["duration"], preview, cancel)
    except Ended:
        raise
    except (FlashError, OSError) as exc:
        try:
            status = stop_session(service, session)
        except FlashError as stop_error:
            raise FlashError("Could not confirm that Flash stopped. Check the song in ACE Music.") from stop_error
        if isinstance(exc, Cancelled) and status == "complete":
            raise Cancelled("Flash finished in ACE Music before cancellation. No take was imported.") from exc
        if isinstance(exc, Cancelled) and status == "failed":
            raise FlashError("Flash failed while stopping. Check the song in ACE Music.") from exc
        raise
    emit(state="generating", phase="exporting", progress=0.97, phaseProgress=-1,
         message="Saving the finished song")
    save_export(service, base, frames, output, cancel)
    execution = {"physicalDevice": report["deviceName"], "executionDevice": report["placement"],
                 "precision": report["precision"]}
    emit(state="done", phase="complete", message="Flash song ready", progress=1.0, phaseProgress=1.0,
         generationDetails={"execution": execution, "sampleRate": RATE, "outputFrames": frames})


def main():
    parser = argparse.ArgumentParser(description="OpenStudio local connector for ACE Music V1 Flash (https://acemusic.ai)")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--probe", action="store_true")
    mode.add_argument("--request", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--cancel", type=Path)
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    if not args.probe and (args.output is None or args.cancel is None):
        parser.error("--request requires --output and --cancel")
    try:
        service = LocalService(local_port())
        if args.probe:
            emit(**service.check())
        else:
            generate(service, args.request, args.output, args.cancel, args.preview)
    except Cancelled as exc:
        emit(state="cancelled", phase="cancelled", message=str(exc), progress=0)
    except (FlashError, OSError, ValueError, OverflowError) as exc:
        # Do not echo HTTP response bodies, request fields, tracebacks or paths.
        message = (str(exc) if isinstance(exc, FlashError) else
                   "Check local Flash files and available disk space." if isinstance(exc, OSError)
                   else "Could not process the Flash request.")
        if args.probe:
            emit(status="blocked" if isinstance(exc, Blocked) else "unavailable", memory=[], notes=[message],
                 loading=isinstance(exc, Loading), offline=isinstance(exc, Offline))
        else:
            emit(state="error", phase="flash_error", message=message, error=message, progress=0)
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

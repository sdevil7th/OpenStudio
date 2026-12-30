"""Offline private macOS instrument and AU returns. Run from the repository root."""
import os
from pathlib import Path
import json
import re
import sys
import subprocess
import zipfile

from native_roundtrip import ROOT, compile_probe, pcm

VOICES = ("synth", "piano", "drums", "dls", "sampler")


def receive(root, voice, browser, original):
    folder = root / browser
    folder.mkdir()
    with zipfile.ZipFile(root / (browser + ".zip")) as archive:
        desc, = archive.infolist()
        if not re.fullmatch(r"OpenStudio-transfer-[a-f0-9-]+\.osproj", desc.filename) or desc.file_size > 8 << 20:
            raise ValueError("Unexpected notes-only archive")
        raw = archive.read(desc)
        data = json.loads(raw)
        track, = data["tracks"]
        clip, = track["midiClips"]
        track["midiClips"] = []
        if data != json.loads(original):
            raise ValueError("Desktop settings changed during transfer")
        on, off = clip["events"]
        pitch = 36 if voice == "drums" else 60
        if (clip["startTime"] != 0 or clip["muted"] or not clip["preserveExactTiming"]
                or on["notePairId"] != off["notePairId"] or not on["notePairId"]
                or (on["note"], off["note"], on["type"], off["type"]) != (pitch, pitch, "noteOn", "noteOff")
                or (on["timestamp"], off["timestamp"], on["velocity"], off["velocity"]) != (.125, .25, 96, 0)):
            raise ValueError("Unexpected note pair")
        (folder / "recall.osproj").write_bytes(raw)
    return folder


def settings(path):
    rows = json.loads(path.read_bytes())
    if len(rows) != 3 or not all(rows):
        raise ValueError("Expected two effects and an instrument")
    return [[(p.get("hostParamId"), p["name"], p["value"]) for p in row] for row in rows]


def check_voice(base, desktop, voice):
    root = base / voice
    root.mkdir()
    (root / "home").mkdir()
    (root / "tmp").mkdir()
    env = dict(os.environ, HOME=str(root / "home"), CFFIXED_USER_HOME=str(root / "home"),
               TMPDIR=str(root / "tmp"), OPENSTUDIO_QA_DEBUG_EXE=str(desktop))

    def execute(folder, mode):
        with (folder / (mode + ".log")).open("xb") as log:
            subprocess.run([base / "probe", folder, f"voice-{voice}-{mode}"], env=env, cwd=root,
                           timeout=120, stdout=log, stderr=subprocess.STDOUT, check=True)

    execute(root, "prepare")
    original = (root / "template.osproj").read_bytes()
    before = settings(root / "prepare.json")
    subprocess.run(["node", ROOT / "tools/platform/native_transfer.mjs", root, voice],
                   cwd=ROOT, check=True, timeout=240)
    if original != (root / "template.osproj").read_bytes():
        raise ValueError("Source template changed")
    for browser in ("chromium", "webkit", "firefox"):
        folder = receive(root, voice, browser, original)
        for mode in ("recall", "reopen"):
            execute(folder, mode)
            if settings(folder / (mode + ".json")) != before:
                raise ValueError(f"{voice} {browser} {mode} state mismatch")
            active = pcm(folder / (mode + "-active.wav"))
            bypass = pcm(folder / (mode + "-bypass.wav"))
            if active == bypass:
                raise ValueError("Filters have no measurable effect")
            print("PASS", voice, browser, mode, sum(map(len, before)), "controls, distinct renders", flush=True)


if __name__ == "__main__":
    if len(sys.argv) < 2 or any(name not in VOICES for name in sys.argv[2:]):
        raise SystemExit("Usage: python3 -B tools/platform/native_voices.py NEW_QA_DIR [synth piano drums dls sampler]")
    os.umask(0o077)
    base = Path(sys.argv[1]).resolve()
    base.mkdir()
    desktop = compile_probe(base)
    failures = []
    for voice in sys.argv[2:] or VOICES:
        try:
            check_voice(base, desktop, voice)
        except (ValueError, subprocess.SubprocessError) as e:
            print("FAIL", voice, str(e)[:260], flush=True)
            failures.append(voice)
    if failures:
        raise SystemExit("Failed voices " + ", ".join(failures))

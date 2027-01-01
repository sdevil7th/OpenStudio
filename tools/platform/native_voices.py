"""Offline private macOS instrument and AU returns. Run from the repository root."""
import argparse
import os
from pathlib import Path
import json
import re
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
    return [[(p.get("hostParamId", p.get("paramId")), p["name"], p["value"]) for p in row] for row in rows]


def check_voice(base, desktop, voice, apple_fx):
    root = base / voice
    root.mkdir()
    (root / "home").mkdir()
    (root / "tmp").mkdir()
    env = dict(os.environ, HOME=str(root / "home"), CFFIXED_USER_HOME=str(root / "home"),
               TMPDIR=str(root / "tmp"), OPENSTUDIO_QA_DEBUG_EXE=str(desktop))

    def execute(folder, mode):
        with (folder / (mode + ".log")).open("xb") as log:
            subprocess.run([base / "probe", folder, f"voice-{voice}-{'au-' if apple_fx else ''}{mode}"], env=env, cwd=root,
                           timeout=120, stdout=log, stderr=subprocess.STDOUT, check=True)

    execute(root, "prepare")
    original = (root / "template.osproj").read_bytes()
    before = settings(root / "prepare.json")
    subprocess.run(["node", ROOT / "tools/platform/native_transfer.mjs", root, voice],
                   cwd=ROOT, check=True, timeout=240)
    if original != (root / "template.osproj").read_bytes():
        raise ValueError("Source template changed")
    reference_pcm = None
    for browser in ("chromium", "webkit", "firefox"):
        folder = receive(root, voice, browser, original)
        for mode in ("recall", "reopen"):
            execute(folder, mode)
            if settings(folder / (mode + ".json")) != before:
                raise ValueError(f"{voice} {browser} {mode} state mismatch")
            active = pcm(folder / (mode + "-active.wav"))
            bypass = pcm(folder / (mode + "-bypass.wav"))
            if active == bypass:
                raise ValueError("Effects have no measurable effect")
            # Deterministic built-ins must survive both reopens and browser transfers.
            if not apple_fx:
                if reference_pcm is None:
                    reference_pcm = (active, bypass)
                elif reference_pcm != (active, bypass):
                    raise ValueError(f"{voice} {browser} {mode} PCM changed")
            print("PASS", voice, browser, mode, sum(map(len, before)), "controls, distinct renders", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("voices", nargs="*", help="Voices to test. Defaults to synth, piano and drums.")
    parser.add_argument("--apple-fx", action="store_true", help="Use AU filters on an AU-enabled host")
    args = parser.parse_args()
    if any(name not in VOICES for name in args.voices):
        parser.error("Available voices: " + ", ".join(VOICES))
    os.umask(0o077)
    base = args.directory.resolve()
    base.mkdir()
    desktop = compile_probe(base)
    failures = []
    for voice in args.voices or (VOICES if args.apple_fx else VOICES[:3]):
        try:
            check_voice(base, desktop, voice, args.apple_fx or voice in ("dls", "sampler"))
        except (ValueError, subprocess.SubprocessError) as e:
            print("FAIL", voice, str(e)[:260], flush=True)
            failures.append(voice)
    if failures:
        raise SystemExit("Failed voices " + ", ".join(failures))

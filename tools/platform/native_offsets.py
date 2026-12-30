"""Offline desktop recall of continuous and gapped arrangements from check_direct.test.mjs."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import wave
import zipfile

from native_roundtrip import compile_probe


def receive(base, archive):
    folder = base / archive.stem
    folder.mkdir()
    with zipfile.ZipFile(archive) as package:
        desc, media = package.infolist()
        if (desc.filename != "OpenStudio-arrangement.osproj" or desc.file_size > 1 << 20
                or not re.fullmatch(r"media/take-[a-f0-9-]+\.wav", media.filename)
                or media.file_size != 58 + 96000 * 8):
            raise ValueError("Unexpected two-second fixture layout")
        raw = package.read(desc)
        project = json.loads(raw)
        track, = project["tracks"]
        first, second = track["clips"]
        gap = archive.stem.endswith("-gap")
        second_frames = tuple(round(second[key] * 48000) for key in ("startTime", "offset", "duration"))
        expected = (55211, 61217, 24403) if gap else (38400, 38400, 57600)
        if (project["mediaPathMode"] != "project-relative-v1" or project["projectSampleRate"] != 48000
                or first["filePath"] != media.filename or second["filePath"] != media.filename
                or first["id"] == second["id"] or first["offset"] != 0 or first["startTime"] != 0
                or first["duration"] != 0.8 or second_frames != expected
                or track.get("recordSafe") is not True or track.get("armed") is not False
                or b"Private test cue" in raw):
            raise ValueError("Split boundaries, source or privacy mismatch")
        (folder / "media").mkdir()
        (folder / media.filename).write_bytes(package.read(media))
        (folder / desc.filename).write_bytes(raw)
    return folder, round(first["duration"] * 48000)


def read_render(path):
    with wave.open(str(path)) as audio:
        if (audio.getnchannels(), audio.getframerate(), audio.getnframes(), audio.getsampwidth()) != (2, 48000, 96000, 3):
            raise ValueError("Expected 96,000 frames of stereo PCM")
        data = audio.readframes(96000)
        if len(data) != 96000 * 6 or not any(data):
            raise ValueError("Truncated or silent output")
        return data


def verify(base, archive):
    folder, split = receive(base, archive)
    env = dict(os.environ, HOME=str(base / "home"), CFFIXED_USER_HOME=str(base / "home"), TMPDIR=str(base / "tmp"))
    for mode in ("continuous", "offsets"):
        with (folder / (mode + ".log")).open("xb") as log:
            subprocess.run([base / "probe", folder, mode], cwd=base, env=env, stdout=log, stderr=subprocess.STDOUT,
                           timeout=120, check=True)
    control = read_render(folder / "continuous.wav")
    restored = read_render(folder / "offsets.wav")
    # Make sure restarting the second clip at source frame zero would be caught.
    span = min(split, 96000 - split, 4096) * 6
    if control[:span] == control[split * 6:split * 6 + span]:
        raise ValueError("Uninformative control for the offset test")
    if archive.stem.endswith("-gap"):
        expected = bytearray(96000 * 6)
        expected[:split * 6] = control[:split * 6]
        expected[55211*6:(55211+24403)*6] = control[61217*6:(61217+24403)*6]
        control = expected
    if restored != control:
        mismatch = [i for i in range(96000) if control[i*6:i*6+6] != restored[i*6:i*6+6]]
        raise ValueError(f"Different PCM at {len(mismatch)} frames, first {mismatch[0]}, last {mismatch[-1]}, split {split}")
    print("PASS", archive.stem, "split", split, "matched all 96,000 native stereo frames", flush=True)


def run(base, transfers):
    base.mkdir(mode=0o700)
    (base / "home").mkdir()
    (base / "tmp").mkdir()
    compile_probe(base)
    for browser in ("chromium", "webkit", "firefox"):
        for provider in ("google", "huggingface"):
            for suffix in ("", "-gap"):
                verify(base, transfers / f"{browser}-{provider}{suffix}.zip")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 -B tools/platform/native_offsets.py NEW_QA_DIR QA_TRANSFERS")
    os.umask(0o077)
    run(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())

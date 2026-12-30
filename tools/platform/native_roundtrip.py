"""Run only with the isolated macOS Debug Makefiles build and a new QA directory."""
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import re
import wave
import zipfile

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / "build"
TARGET = BUILD / "CMakeFiles/OpenStudio.dir"
AMP = Path("/Library/Audio/Plug-Ins/VST3/AmpliTube 5.vst3")


def compile_probe(out):
    flags = dict(line.split(" = ", 1) for line in (TARGET / "flags.make").read_text().splitlines() if " = " in line)
    link = shlex.split((TARGET / "link.txt").read_text())
    obj = out / "check.o"
    args = shlex.split(" ".join(flags["CXX_" + key] for key in ("DEFINES", "INCLUDES", "FLAGS")))
    subprocess.run([link[0], *args, "-I", ROOT / "Source", "-c", Path(__file__).with_suffix(".cpp").resolve(),
                    "-o", obj], cwd=BUILD, check=True)
    link[link.index("CMakeFiles/OpenStudio.dir/Source/Main.cpp.o")] = obj
    target = link.index("-o") + 1
    executable = BUILD / link[target]
    if not executable.is_file() or executable.parent.name != "MacOS" or "/Debug/" not in str(executable):
        raise ValueError("Build desktop Debug first")
    link[target] = out / "probe"
    subprocess.run(link, cwd=BUILD, check=True)
    return executable


def unpack(out, browser):
    root = out / browser
    root.mkdir()
    with zipfile.ZipFile(out / (browser + ".zip")) as z:
        desc, media = z.infolist()
        if not (re.fullmatch(r"OpenStudio-transfer-[a-f0-9-]+\.osproj", desc.filename)
                and re.fullmatch(r"transfer-[a-f0-9-]+/take-[a-f0-9-]+\.wav", media.filename)
                and desc.file_size <= 8 << 20 and media.file_size <= 1 << 20):
            raise ValueError("Unexpected QA archive layout")
        raw = z.read(desc)
        track, = json.loads(raw)["tracks"]
        clip, = track["clips"]
        track["clips"] = []
        if track != json.loads((out / "template.osproj").read_bytes())["tracks"][0]:
            raise ValueError("Template state changed")
        if clip["filePath"] != media.filename or clip["duration"] != 1:
            raise ValueError("Returned media reference changed")
        (root / media.filename).parent.mkdir()
        (root / media.filename).write_bytes(z.read(media))
        (root / "recall.osproj").write_bytes(raw)
    return root


def pcm(file):
    with wave.open(str(file)) as audio:
        if (audio.getnchannels(), audio.getframerate(), audio.getnframes(), audio.getsampwidth()) != (2, 48000, 48000, 3):
            raise ValueError("Expected exactly one stereo second")
        buf = audio.readframes(48000)
        if len(buf) != 288000 or max(abs(int.from_bytes(buf[i:i + 3], 'little', signed=True))
                                     for i in range(0, len(buf), 3)) < 256:
            raise ValueError("Truncated or silent render")
        return hashlib.sha256(buf).hexdigest()


def params(file):
    return [(p["hostParamId"], p["value"]) for p in json.loads(file.read_bytes())]


def run(out):
    subprocess.run(["codesign", "--verify", "--strict", '-R=anchor apple generic and certificate leaf[subject.OU] = "S78FW55573" and identifier "com.ikmultimedia.AmpliTube5"', AMP], check=True)
    out.mkdir(mode=0o700)
    home = out / "home"
    home.mkdir()
    (out / 'tmp').mkdir()
    executable = compile_probe(out)
    env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home), TMPDIR=str(out / 'tmp'),
               OPENSTUDIO_QA_DEBUG_EXE=str(executable))
    def execute(folder, mode):
        with (folder / (mode + ".log")).open("xb") as log:
            subprocess.run([out / "probe", folder, mode], env=env, cwd=out, timeout=120,
                           stdout=log, stderr=subprocess.STDOUT, check=True)

    execute(out, "prepare")
    before = (out / "template.osproj").read_bytes()
    subprocess.run(["node", ROOT / "tools/platform/native_transfer.mjs", out], cwd=ROOT, check=True)
    if before != (out / "template.osproj").read_bytes():
        raise ValueError("Original project changed")
    saved = params(out / "settings.json")
    if not saved or saved == params(out / 'defaults.json'):
        raise ValueError('No non-default control available for recheck')
    print(len(saved), 'parameters including one changed control', flush=True)
    for browser in ("chromium", "webkit", "firefox"):
        folder = unpack(out, browser)
        for mode in ("recall", "reopen"):
            execute(folder, mode)
            current = params(folder / (mode + ".json"))
            if not current or current != saved:
                raise ValueError("Vendor parameter mismatch after " + mode)
            active = pcm(folder / (mode + "-active.wav"))
            bypass = pcm(folder / (mode + "-bypass.wav"))
            if active == bypass:
                raise ValueError("Active and bypass PCM identical")
            print(browser, mode, "matched controls, active and bypass distinct", flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 tools/platform/native_roundtrip.py NEW_QA_DIRECTORY")
    os.umask(0o077)
    run(Path(sys.argv[1]).resolve())

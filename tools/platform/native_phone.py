"""Headless phone mix round trip, using the isolated desktop Debug objects."""
from pathlib import Path
import json
import os
import re
import subprocess
import sys
import zipfile

from native_roundtrip import ROOT, compile_probe


def render(root):
    with zipfile.ZipFile(root / "phone.zip") as z:
        files = z.infolist()
        if (len(files) != 3 or {f.filename for f in files} != {
                "OpenStudio-reference.osproj", "media/studio-reference.wav",
                next((f.filename for f in files if re.fullmatch(r"media/take-[a-f0-9-]+\.wav", f.filename)), "")}
                or any(f.file_size > 1 << 20 or f.compress_type != zipfile.ZIP_STORED for f in files)):
            raise ValueError("Expected only the two-second QA fixture")
        for item in files:
            target = root / item.filename
            target.parent.mkdir(exist_ok=True)
            with target.open("xb") as dest:
                dest.write(z.read(item))
    work = root.parent
    env = dict(os.environ, HOME=str(work / "home"), CFFIXED_USER_HOME=str(work / "home"),
               TMPDIR=str(work / "tmp"))
    with (root / "render.log").open("xb") as log:
        subprocess.run([work / "probe", root, "phone-mix"], cwd=work, env=env, timeout=120,
                       stdout=log, stderr=subprocess.STDOUT, check=True)
    descriptor, = root.glob("*/session.osproj")
    mix, = descriptor.parent.glob("StudioMix-*.wav")
    print(json.dumps([str(descriptor), str(mix)]))


def run(work):
    work.mkdir(mode=0o700)
    for name in ["home", "tmp", "fixture"]:
        (work / name).mkdir()
    app = compile_probe(work)
    subprocess.run(["node", ROOT / "tools/platform/native_phone.mjs", work / "fixture"], cwd=ROOT, check=True,
                   env=dict(os.environ, OPENSTUDIO_QA_DEBUG_EXE=str(app), PYTHON=sys.executable))


if __name__ == "__main__":
    if len(sys.argv) == 2:
        run(Path(sys.argv[1]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--render":
        render(Path(sys.argv[2]).resolve())
    else:
        raise SystemExit("Usage: python3 tools/platform/native_phone.py NEW_QA_DIRECTORY")

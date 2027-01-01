"""Run the current packaged Speech workspace on a Linux or macOS SSH host.

Only the shipped web assets, test fixtures, and worker source go to a private
temporary directory. No project, model pack, voice or credential is transferred.
Does not change an existing checkout, install a system package or start the DAW.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
FILES = [
    "frontend/e2e/indic-speech.spec.ts", "frontend/e2e/indic-voices.spec.ts",
    "frontend/e2e/dubbing-editor.spec.ts", "frontend/e2e/support/dubbingScene.ts",
    "frontend/playwright.config.ts", "frontend/src/utils/cloneLanguages.ts", "frontend/e2e/support/platformInput.ts",
    "tools/test_voice_clone.py", "tools/test_indic_speech.py", "tools/voice_clone.py",
    "tools/voice-clone-model.json", "tools/voice-design-model.json",
    "tools/desktop_protection.py", "tools/indic_speech.py", "tools/indic_speech_install.py", "tools/indic_speech_engines.py",
    "tools/indic-speech-models.json", "tools/voice-clone-requirements-windows-cpu.txt",
    "tools/voice-clone-requirements-macos-cpu.txt", "tools/voice-clone-requirements-linux-cpu.txt",
    "tools/voice-clone-licenses.md", "tools/voice-clone-Apache-2.0.txt",
]

REMOTE = r"""
import hashlib, json, os, platform, shutil, subprocess, sys, tarfile, tempfile
from pathlib import Path
print("Host:",platform.system(),platform.machine(),platform.python_version(),flush=True)
if platform.system() == "Darwin":
    # Release the idle-sleep assertion automatically when this test process exits.
    subprocess.Popen(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
with tempfile.TemporaryDirectory(prefix="openstudio-speech-") as root:
    # On macOS /var is a symlink. Keep all test inputs under a real directory
    # so the workers can enforce their normal no-linked-ancestors policy.
    physical=Path(root).resolve(strict=True)
    os.chdir(physical)
    os.environ["TMPDIR"]=str(physical)
    with tarfile.open(fileobj=sys.stdin.buffer,mode="r|gz") as bundle:
        for member in bundle:
            p=Path(member.name)
            if p.is_absolute() or ".." in p.parts or not member.isfile():
                raise ValueError("Unexpected input")
            p.parent.mkdir(parents=True,exist_ok=True)
            with bundle.extractfile(member) as src, p.open("xb") as out:
                shutil.copyfileobj(src,out)
    manifest=json.loads(Path("manifest.json").read_text())
    for path,expected in manifest["sha"].items():
        if hashlib.sha256(Path(path).read_bytes()).hexdigest()!=expected:
            raise ValueError("Test input mismatch")
    print("Verified",len(manifest["sha"]),"inputs",flush=True)
    python=subprocess.call([sys.executable,"-m","unittest","-v","test_voice_clone","test_indic_speech.PackTests"],cwd="tools")
    os.chdir("frontend")
    expected="v"+manifest["node"]
    def selected_node():
        if not (shutil.which("node") and shutil.which("npm")):
            return False
        return subprocess.run(["node","--version"],capture_output=True,text=True,timeout=10).stdout.strip()==expected
    candidates=[Path.home()/".nvm/versions/node"/expected/"bin",
                Path.home()/".local/share/fnm/node-versions"/expected/"installation/bin"]
    for directory in candidates:
        if selected_node():
            break
        if (directory/"npm").is_file() and (directory/"node").is_file():
            os.environ["PATH"]=str(directory)+os.pathsep+os.environ["PATH"]
    if platform.system()=="Darwin" and platform.machine()=="arm64":
        for directory in [Path.home()/".volta/bin", Path.home()/".local/share/mise/shims",
                          *Path("/opt/homebrew/opt").glob("node*/bin")]:
            os.environ["PATH"]+=os.pathsep+str(directory)
        # Non-interactive SSH shells don't always have a Node runtime.
        if not selected_node():
            name="node-v26.15.1-darwin-arm64"
            archive=physical/(name+".tar.gz")
            print("Downloading temporary Node.js for macOS arm64",flush=True)
            subprocess.run(["/usr/bin/curl","-q","--fail","--silent","--show-error","--max-time","180",
                            "-o",str(archive),"https://nodejs.org/dist/v26.15.1/"+archive.name],check=True)
            # SHA-256 from the official v26.15.1 release checksums.
            if hashlib.sha256(archive.read_bytes()).hexdigest()!="61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515":
                raise ValueError("Unexpected Node.js archive")
            subprocess.run(["/usr/bin/tar","-xzf",str(archive),"-C",str(physical)],check=True)
            archive.unlink()
            os.environ["PATH"]=str(physical/name/"bin")+os.pathsep+os.environ["PATH"]
    if not selected_node():
        raise RuntimeError(f"Speech QA requires Node {expected} with npm on the test host.")
    subprocess.run(["node","-v"],check=True)
    os.environ["npm_config_cache"]=str(physical/"npm-cache")
    Path("package.json").write_text(json.dumps({"private":True,"type":"module"}))
    pwd=Path.cwd()
    for base in [Path.home()/p for p in ("Documents/Codes","Developer","Projects","Codes","")]:
        modules=base/"OpenStudio/frontend/node_modules"
        version=modules/"@playwright/test/package.json"
        if version.is_file() and json.loads(version.read_text())["version"]==manifest["pw"]:
            Path("node_modules").symlink_to(modules,target_is_directory=True)
            break
    else:
        subprocess.run(["npm","install","--ignore-scripts","--no-fund","--no-audit","--prefer-offline",
                        "@playwright/test@"+manifest["pw"]],check=True,timeout=180)
    pw=str(pwd/"node_modules/.bin/playwright")
    engine="webkit" if platform.system()=="Darwin" else "chromium"
    os.environ.update({"OPENSTUDIO_DUBBING_WEBUI":str(pwd/"dist"),"CI":"1","FORCE_COLOR":"0"})
    check=subprocess.run(["node","-e","const b=require('@playwright/test')."+engine+
                          ";b.launch().then(x=>x.close()).catch(()=>process.exit(1))"])
    if check.returncode:
        os.environ["PLAYWRIGHT_BROWSERS_PATH"]=str(pwd/"browsers")
        subprocess.run([pw,"install",engine]+(["--only-shell"] if engine=="chromium" else []),check=True,timeout=240)
    tests = [pw, "test", "indic-speech.spec.ts", "indic-voices.spec.ts", "dubbing-editor.spec.ts",
             "--project=" + engine]
    if manifest["discoveryOnly"]:
        # Keep the shipped UI, fixture and assertions identical to the full run.
        # Timestamp each Playwright call to distinguish slow boot from a control that never appears.
        tests.extend(["--grep", "Getting Started and Help Reference", "--timeout", "90000"])
        os.environ["DEBUG"] = "pw:api"
        print("Focused discovery check with a 90-second test budget", flush=True)
    ui = subprocess.call(tests)
    print("Worker tests exit",python,"Packaged",engine,"exit",ui,flush=True)
    sys.exit(1 if python or ui else 0)
"""


def package(discovery_only=False):
    dist = ROOT / "frontend/dist"
    if not (dist / "index.html").exists():
        raise RuntimeError("Build the frontend first")
    files = sorted([ROOT / p for p in FILES] + [p for p in dist.rglob("*") if p.is_file()])
    version = json.loads((ROOT / "frontend/node_modules/@playwright/test/package.json").read_bytes())["version"]
    sha = {}
    output = io.BytesIO()
    with tarfile.open(mode="w:gz", fileobj=output) as bundle:
        def put(name, data):
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            bundle.addfile(entry, io.BytesIO(data))
        for p in files:
            if p.is_symlink() or not p.resolve().is_relative_to(ROOT):
                raise RuntimeError("Unexpected linked file")
            name = p.relative_to(ROOT).as_posix()
            data = p.read_bytes()
            sha[name] = hashlib.sha256(data).hexdigest()
            put(name, data)
        node_version = (ROOT / "frontend/.nvmrc").read_text(encoding="utf-8").strip()
        put("manifest.json", json.dumps({"sha": sha, "pw": version, "node": node_version, "discoveryOnly": discovery_only}).encode())
    return output.getvalue(), hashlib.sha256(json.dumps(sha, sort_keys=True).encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hosts", nargs="*", help="Known SSH host aliases or user@host")
    parser.add_argument("--discovery-only", action="store_true",
                        help="Rerun the Getting Started and Help case with timing diagnostics in a separate log.")
    args = parser.parse_args()
    payload, digest = package(args.discovery_only)
    print("Input SHA-256", digest, "compressed bytes", len(payload), flush=True)
    failed = False
    for host in args.hosts:
        if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@-]*", host):
            parser.error("Use a host name or user@host.")
        import shlex
        suffix = "-discovery.log" if args.discovery_only else ".log"
        log = ROOT / "build" / ("speech-platform-" + host + suffix)
        command = "export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH; python3 -u -c " + shlex.quote(REMOTE)
        with log.open("wb") as out:
            out.write(("Input SHA-256 " + digest + "\n").encode())
            out.flush()
            print(host, "running, see", log, flush=True)
            result = subprocess.run(["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
                                     "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
                                     "-o", "ConnectTimeout=8", host, command], input=payload, stdout=out, stderr=out)
            out.write(("\nSSH exit " + str(result.returncode) + "\n").encode())
        print(host, "exit", result.returncode, flush=True)
        failed |= result.returncode != 0
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())

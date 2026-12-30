"""Seal the local Debug bundle only after its scripts and frontend are current."""
from __future__ import annotations

import argparse
import filecmp
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

CODESIGN = "/usr/bin/codesign"


def matches(path: Path, identity: str) -> bool:
    args = [CODESIGN, "--verify", "--strict", "--all-architectures"]
    if path.suffix == ".app":
        args.append("--deep")
    if identity:
        args.extend(["-R", f'=certificate leaf = H"{identity}"'])
    return subprocess.run([*args, str(path)], stderr=subprocess.PIPE).returncode == 0


def sign(path: Path, identity: str) -> None:
    # Never search for an arbitrary identity or fall back after a key error.
    subprocess.run([CODESIGN, "--force", "--timestamp=none", "--sign",
                    identity or "-", str(path)], check=True)


def refresh_frontend(app: Path, frontend: Path, version: str) -> None:
    # The ordinary POST_BUILD copy does not run on a frontend-only change.
    # Avoid rewriting the build timestamp (and changing the code signature)
    # when the packaged files are already identical.
    if not frontend.exists():
        return  # Native-only development, as in the main CMake recipe.
    if not (frontend / "index.html").is_file() or not any((frontend / "assets").glob("*.js")):
        raise ValueError("Incomplete frontend/dist. Build the frontend before launching.")
    resources = app / "Contents/Resources"
    target = resources / "webui"
    manifest = resources / "OpenStudio.build-identity.json"
    if target.is_symlink() or resources.is_symlink() or manifest.is_symlink():
        raise ValueError("The packaged frontend must be owned by the Debug bundle.")

    def files(root):
        return {p.relative_to(root) for p in root.rglob("*") if p.is_file()}

    source = files(frontend)
    if manifest.is_file() and source == files(target) and all(
            filecmp.cmp(frontend / p, target / p, shallow=False) for p in source):
        return
    with tempfile.TemporaryDirectory(dir=app.parent, prefix=".webui-") as temp:
        stage = Path(temp) / "new"
        old = Path(temp) / "old"
        previous_manifest = Path(temp) / "identity.json"
        shutil.copytree(frontend, stage)
        if manifest.exists():
            shutil.copy2(manifest, previous_manifest)
        if target.exists():
            target.rename(old)
        try:
            stage.rename(target)
            subprocess.run([sys.executable, str(Path(__file__).with_name("build-symbols.py")),
                            "identity", "--app", str(app), "--version", version,
                            "--configuration", "Debug"], check=True)
        except BaseException:
            if target.exists():
                target.rename(stage)
            if old.exists():
                old.rename(target)
            if previous_manifest.exists():
                previous_manifest.replace(manifest)
            else:
                manifest.unlink(missing_ok=True)
            raise


def finalize(app: Path, frontend: Path, identity: str, version: str) -> None:
    if (app.name != "OpenStudio.app" or app.parent.name != "Debug" or app.is_symlink()
            or app.resolve().parent.name != "Debug"):
        raise ValueError("Only a local Debug/OpenStudio.app can be finalized.")
    if identity and not re.fullmatch(r"[a-fA-F0-9]{40}", identity):
        raise ValueError("Use the full 40-hex fingerprint of a local code signing identity.")
    contents = app / "Contents"
    helper = contents / "Helpers/OpenStudioUpdateInstaller"
    for child in (contents / "MacOS/OpenStudio", helper, contents / "Info.plist"):
        if not child.is_file() or child.is_symlink() or child.parent.is_symlink() or contents.is_symlink():
            raise ValueError(f"Missing or linked Debug bundle component: {child.name}")
    refresh_frontend(app, frontend, version)
    # Only the private development Mac bundle has this client. Keep the
    # runtime outside webui so it is never a WebView-served resource.
    builder = frontend.parent / "cloud" / "build.mjs"
    signing = [helper, app]
    if builder.is_file():
        runtime = contents / "Helpers/OpenStudioSyncNode"
        worker = contents / "Resources/StudioSync"
        if runtime.is_symlink() or worker.is_symlink() or worker.parent.is_symlink():
            raise ValueError("Linked private sync components are not supported.")
        subprocess.run(["node", str(builder), str(worker), str(runtime.parent), "--runtime"], check=True)
        # Keep the relative import of the existing bundled translator intact.
        scripts = contents / "Resources/scripts"
        adapter = scripts / "platform/multilingual.py"
        if scripts.is_symlink() or adapter.parent.is_symlink() or adapter.is_symlink():
            raise ValueError("Linked local job components are not supported.")
        adapter.parent.mkdir(exist_ok=True)
        shutil.copyfile(builder.parents[2] / "tools/platform/multilingual.py", adapter)
        signing.insert(0, runtime)
    for path in signing:
        if matches(path, identity):
            continue
        sign(path, identity)
        if not matches(path, identity):
            raise RuntimeError(f"Failed to verify the Debug signature of {path.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--frontend", type=Path, required=True)
    parser.add_argument("--identity", default="")
    parser.add_argument("--version", required=True)
    parser.add_argument("--configuration", required=True)
    args = parser.parse_args()
    if sys.platform == "darwin" and args.configuration == "Debug":
        finalize(args.app, args.frontend, args.identity, args.version)

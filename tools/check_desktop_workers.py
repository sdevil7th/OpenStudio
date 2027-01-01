"""Exercise the built desktop app. Only the pinned stock speech pack is fetched."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


CASES = (
    ("project-media", "--project-media-regression-headless"),
    ("voice", "--voice-cloning-regression-headless"),
    ("collaboration", "--collaboration-regression-headless"),
    ("speech", "--speech-regression-headless", "--setup-stock-for-test"),
    ("isolation", "--isolated-plugin-self-test"),
)


def check(app, root, name, *flags):
    folder = root / name
    folder.mkdir()
    report = folder / "result.json"
    # The isolation self-test takes a directory and writes its own result.json.
    args = [str(app), *flags]
    args.extend([str(folder)] if name == "isolation" else ["--report", str(report)])
    print(f"Checking {name}...", flush=True)
    environment = os.environ.copy()
    if os.name == "nt" and name == "collaboration":
        # Restrict only the child. A packaged worker must not depend on a
        # developer shell. Keep the interpreter and Windows system DLLs.
        environment["PATH"] = os.pathsep.join((str(Path(sys.executable).parent),
                                               str(Path(os.environ["SystemRoot"]) / "System32")))
    process = subprocess.run(args, cwd=folder, timeout=360, check=False, env=environment)
    if not report.is_file():
        raise RuntimeError(f"{name} produced no report (exit {process.returncode})")
    result = json.loads(report.read_text(encoding="utf-8-sig"))
    if not isinstance(result, dict) or not isinstance(result.get("checks", []), list):
        raise RuntimeError(f"{name} returned an invalid report")
    passed = result.get("passed" if name == "isolation" else "overallPass")
    checks = result.get("checks", [])
    label = "id" if name == "project-media" else "name"
    if any(not isinstance(item, dict) or not isinstance(item.get(label), str) or not item[label] for item in checks):
        raise RuntimeError(f"{name} returned an invalid check")
    failures = [item[label] for item in checks if item.get("pass") is not True]
    if process.returncode or passed is not True or not checks or failures:
        # Do not print the complete document, paths to private fixtures or voice records.
        reason = result.get("error") or ", ".join(failures) or "missing or unsuccessful checks"
        raise RuntimeError(f"{name} failed (exit {process.returncode}): {reason}")
    print(f"{name} passed {len(checks)} checks", flush=True)


def packaged_bytecode(app):
    assets = app.parent.parent / "Resources" if sys.platform == "darwin" else app.parent
    return {path: path.stat().st_mtime_ns for path in (assets / "scripts").rglob("*.pyc")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True, type=Path, help="Path to the built OpenStudio executable")
    args = parser.parse_args()
    app = args.app.expanduser().resolve()
    if not app.is_file() or not os.access(app, os.X_OK):
        parser.error(f"Expected an executable at {app}")
    try:
        # Resolve macOS /var aliases before the app validates the fixture paths.
        with tempfile.TemporaryDirectory(prefix="osw-") as directory:
            root = Path(directory).resolve()
            before = packaged_bytecode(app)
            for case in CASES:
                check(app, root, *case)
                if packaged_bytecode(app) != before:
                    raise RuntimeError(f"{case[0]} changed Python bytecode in the application bundle")
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f"Desktop worker qualification failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

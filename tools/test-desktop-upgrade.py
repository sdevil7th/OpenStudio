"""Exercise real package transitions on disposable Verify runners, without publication."""
import argparse
import ctypes
import hashlib
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

PREVIOUS = "0.1.09"
# Reviewed release assets. Never install a mutable latest download or trust
# a checksum fetched alongside the installer at test time.
BASELINES = {
    "win32": ("OpenStudio-Setup-x64.exe", "998b075465f7a98c082046945294a8b786dcd378fbb868af3d89d35082549420"),
    "linux": ("OpenStudio-0.1.09-1-ubuntu-22.04-amd64.deb", "69f6f1819fa31c25257f7e8a1d658816982a646cf6746a74e53a5233e37a5534"),
    "darwin": ("OpenStudio-macOS.dmg", "37cd9efb8a8f4b66e32c27c0955bbf7f93c848bc93cce64f78aa44981accefc2"),
}


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def run(*args):
    subprocess.run(args, check=True, timeout=300)


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as src:
        for chunk in iter(lambda: src.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def baseline(work, local):
    name, expected = BASELINES[sys.platform]
    path = local or work / name
    if not local:
        run("curl.exe" if sys.platform == "win32" else "curl",
            "-fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
            "-o", path, f"https://github.com/sdevil7th/OpenStudio/releases/download/v{PREVIOUS}/{name}")
    require(digest(path) == expected, "Previous installer checksum mismatch")
    return path


def check_version(root, version):
    actual = (root / "OpenStudio.version").read_text(encoding="utf-8-sig").strip()
    require(actual == version, f"Expected {version}, found {actual}")


def startup(exe, report):
    run(exe, "--startup-self-test", "--report", report)
    require("shellReady=true" in report.read_text(encoding="utf-8-sig").splitlines(),
            "Upgraded shell did not report ready")


def windows(work, previous, candidate, version):
    root = work / "Installed OpenStudio"
    flags = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", "/NOICONS", f"/DIR={root}"]
    run(previous, *flags)
    try:
        check_version(root, PREVIOUS)
        run(candidate, *flags)
        check_version(root, version)
        startup(root / "OpenStudio.exe", work / "upgrade.txt")
        # Damage only our disposable copy. Reinstall must restore this exact asset.
        index = root / "webui/index.html"
        expected = digest(index)
        index.unlink()
        run(candidate, *flags)
        check_version(root, version)
        require(digest(index) == expected, "Reinstall failed to restore the packaged frontend")
        startup(root / "OpenStudio.exe", work / "repair.txt")
    finally:
        run(root / "unins000.exe", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART")
    require(not (root / "OpenStudio.exe").exists(), "Uninstaller left the application behind")


def linux(work, previous, candidate, version):
    # A clean installation was exercised in this same ephemeral job.
    root = Path("/usr/lib/openstudio")
    check_version(root, version)
    run("sudo", "dpkg", "--remove", "openstudio")
    run("sudo", "dpkg", "--install", previous)
    check_version(root, PREVIOUS)
    run("sudo", "dpkg", "--install", candidate)
    check_version(root, version)
    mismatches = subprocess.check_output(["dpkg", "--verify", "openstudio"], text=True, timeout=90)
    require(not mismatches.strip(), f"Installed files differ from the candidate package: {mismatches}")
    startup("/usr/bin/OpenStudio", work / "upgrade.txt")


def mac(work, previous, candidate, version):
    from macos_qa_dmg import mounted_qa_dmg

    installed, staged = work / "Current/OpenStudio.app", work / "Staged/OpenStudio.app"
    identities = []
    for image, app, expected in [(previous, installed, PREVIOUS), (candidate, staged, version)]:
        app.parent.mkdir()
        with mounted_qa_dmg(image) as volume:
            run("ditto", volume / "OpenStudio.app", app)
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        require(info["CFBundleShortVersionString"] == expected, "Unexpected Mac bundle version")
        identities.append(info["CFBundleIdentifier"])
    require(identities[0] and identities[0] == identities[1], "Mac bundle identity changed")
    binary = Path("Contents/MacOS/OpenStudio")
    old, new = digest(installed / binary), digest(staged / binary)

    def swap():
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.renamex_np(os.fsencode(installed), os.fsencode(staged), 2):  # RENAME_SWAP
            raise OSError(ctypes.get_errno(), "Mac bundle exchange failed")

    swap()
    try:
        require(digest(installed / binary) == new, "Upgrade did not install the candidate")
        run("codesign", "--verify", "--deep", "--strict", installed)
        startup(installed / binary, work / "upgrade.txt")
    finally:
        swap()
    require(digest(installed / binary) == old and digest(staged / binary) == new,
            "Rollback did not restore the original application")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--baseline", type=Path)
    args = parser.parse_args()
    if sys.platform != "darwin":
        require(os.environ.get("GITHUB_ACTIONS") == "true"
                and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted",
                "Machine-wide installation tests require a disposable GitHub-hosted runner")
    candidate = args.candidate.resolve(strict=True)
    require(candidate.is_file() and args.version != PREVIOUS, "Expected a new candidate package")
    with tempfile.TemporaryDirectory(prefix="openstudio-upgrade-") as tmp:
        work = Path(tmp)
        previous = baseline(work, args.baseline)
        print(f"{sys.platform} upgrade {PREVIOUS} to {args.version}, candidate SHA-256 {digest(candidate)}", flush=True)
        {"win32": windows, "linux": linux, "darwin": mac}[sys.platform](work, previous, candidate, args.version)
        print("Package upgrade and startup passed. No public update feed was changed.")


if __name__ == "__main__":
    main()

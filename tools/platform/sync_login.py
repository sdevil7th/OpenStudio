#!/usr/bin/env python3
"""Export one inactive user-login definition for an already connected Studio project."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import plistlib
import re
import stat
import sys

from studio_sync import vault
from studio_sync.contract import MARKER, SyncError
from studio_sync.files import Directory, Envelope, LEDGER, check, digest, parse
from sync import profile_id

PROVIDERS = ("google", "huggingface")


def _path(path: Path) -> str:
    value = str(path)
    check(path.is_absolute() and value.isprintable(), "Use an absolute path without control characters.")
    return value


def _interpreter() -> Path:
    # Resolving bin/python itself would lose the venv and its dependencies.
    exe = Path(sys.executable)
    prefix = Path(sys.prefix)
    check(prefix != Path(sys.base_prefix) and (prefix / "pyvenv.cfg").is_file()
          and exe.is_absolute() and exe.parent.resolve() == (prefix / "bin").resolve()
          and exe.is_file() and os.access(exe, os.X_OK),
          "Run the exporter with the Python interpreter in your companion virtual environment.")
    return exe


def _check_connection(folder: Directory, provider: str, profile: str):
    # Authenticate the local folder before generating anything. There is no
    # sign-in, connection attempt, setup command or token exchange here.
    message = "Run setup and verify this folder with the selected provider first."
    saved = vault.get("project", profile)
    check(saved, message)
    record = parse(saved.encode())
    binding = record.get("binding")
    check(record.get("provider") == provider and isinstance(binding, dict)
          and isinstance(record.get("code"), str) and vault.get(provider, profile), message)
    key = Envelope(record["code"])
    marker = folder.read(MARKER)
    space = key.marker(marker)["space"]
    check(space == binding.get("space") and digest(marker) == binding.get("marker"), message)
    check(folder.path(LEDGER).is_file(), message)
    ledger = parse(key.unpack(folder.read(LEDGER)))
    objects = ledger.get("objects")
    identity = binding.get("identity")
    check(isinstance(identity, str) and re.fullmatch("[a-f0-9]{64}", identity)
          and ledger.get("identity") == identity and ledger.get("space") == space
          and isinstance(objects, dict) and isinstance(objects.get(MARKER), dict)
          and objects[MARKER].get("sha") == binding["marker"], message)


def _argv(provider: str, root: Path, interval: int) -> list[str]:
    check(provider in PROVIDERS and type(interval) is int and 60 <= interval <= 240,
          "Choose a supported provider and a poll interval from 60 to 240 seconds.")
    script = Path(__file__).resolve().with_name("sync.py")
    check(script.is_file() and not script.is_symlink(), "Use the installed companion checkout.")
    return [_path(_interpreter()), "-B", "-E", "-s", _path(script), provider, "--folder",
            _path(root), "--interval", str(interval)]


def _launch_agent(label: str, args: list[str]) -> bytes:
    return plistlib.dumps({
        "Label": label,
        "Program": args[0],
        "ProgramArguments": args,
        "RunAtLoad": True,
        "KeepAlive": False,
        "LimitLoadToSessionType": "Aqua",
        "ProcessType": "Background",
        "Umask": 0o077,
    })


def _systemd_unit(args: list[str]) -> bytes:
    def quote(arg: str) -> str:
        # systemd unquotes each complete word and expands % specifiers.
        return '"' + arg.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%") + '"'

    # The ':' modifier suppresses environment expansion (including literal
    # dollar signs in file names). No shell, globbing or string command.
    command = " ".join(quote(word) for word in [":" + args[0], *args[1:]])
    return (
        "[Unit]\n"
        "Description=OpenStudio working project sync\n"
        "\n[Service]\n"
        "Type=exec\n"
        f"ExecStart={command}\n"
        "Restart=no\n"
        "KillSignal=SIGINT\n"
        "UMask=0077\n"
        "NoNewPrivileges=yes\n"
        "StandardInput=null\n"
        "StandardOutput=null\n"
        "\n[Install]\n"
        "WantedBy=default.target\n"
    ).encode("utf-8")


def _stage(destination: Path, filename: str, data: bytes):
    # No activation suffix. Never overwrite an existing export or a link.
    directory = os.open(destination, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        status = os.fstat(directory)
        check(status.st_uid == os.getuid() and not status.st_mode & (stat.S_IWGRP | stat.S_IWOTH),
              "Choose a staging directory you own that other users cannot write.")
        try:
            fd = os.open(filename, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        except FileExistsError:
            raise SyncError("An export already exists. Review it or choose a different staging directory.") from None
        with os.fdopen(fd, "wb") as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
    finally:
        os.close(directory)


def export(provider: str, project: Path, destination: Path, interval: int) -> Path:
    check(sys.platform in ("darwin", "linux"), "Login export is available on macOS and Linux.")
    check(os.geteuid() != 0, "Run this command as the desktop user.")
    folder = Directory(project.expanduser())
    args = _argv(provider, folder.root, interval)
    stage = destination.expanduser()
    check(stage.is_dir() and not stage.is_symlink(), "Choose an existing staging directory without a link.")
    stage = stage.resolve(strict=True)
    _path(stage)
    check(not stage.is_relative_to(folder.root), "Place the export outside your project.")
    profile = profile_id(folder.root)
    _check_connection(folder, provider, profile)
    label = f"org.openstudio.sync.{provider}.{profile}"
    if sys.platform == "darwin":
        name, data = label + ".plist.export", _launch_agent(label, args)
    else:
        name, data = label + ".service.export", _systemd_unit(args)
    folder.guard()
    _stage(stage, name, data)
    return stage / name


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("provider", choices=PROVIDERS)
    parser.add_argument("--folder", type=Path, required=True, help="Existing connected Studio folder")
    parser.add_argument("--export-dir", type=Path, required=True, help="Existing private staging directory")
    parser.add_argument("--interval", type=int, default=150, help="Idle remote poll interval in seconds (60–240)")
    args = parser.parse_args()
    try:
        path = export(args.provider, args.folder, args.export_dir, args.interval)
    except SyncError as error:
        print(str(error), file=sys.stderr)
        return 2
    except (OSError, RuntimeError, ValueError):
        print("Unable to export. Check paths, local connection and file permissions.", file=sys.stderr)
        return 3
    print("Inactive login definition saved to", path)
    print("Review it before installing. See tools/platform/studio_sync/login.md. No service was started.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

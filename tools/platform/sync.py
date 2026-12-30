#!/usr/bin/env python3
"""Sync a single user-selected encrypted working project. No listener or hosted relay."""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import getpass
import hashlib
import json
import os
from pathlib import Path
import random
import sys
import time
import warnings

from studio_sync import vault
from studio_sync.contract import MARKER, NAME, SyncError
from studio_sync.engine import Project, bind
from studio_sync.files import Directory, Envelope, check, parse


def parser():
    from studio_sync import drive, huggingface
    root = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    options = root.add_subparsers(dest="provider", required=True)
    for name, provider in [("google", drive), ("huggingface", huggingface)]:
        command = options.add_parser(name, allow_abbrev=False)
        command.add_argument("--folder", type=Path, required=True, help="One dedicated OpenStudio Sync subfolder")
        actions = command.add_mutually_exclusive_group()
        actions.add_argument("--setup", action="store_true", help="Connect this folder and remember it in the OS vault")
        actions.add_argument("--disconnect", action="store_true", help="Forget the local connection without deleting music")
        command.add_argument("--join", action="store_true", help="With --setup, open an existing remote project")
        command.add_argument("--once", action="store_true", help="Check and transfer once, then exit")
        command.add_argument("--interval", type=int, default=150, help="Idle remote poll interval in seconds (60–240)")
        provider.configure(command)
        command.set_defaults(adapter=provider)
    return root


def profile_id(path: Path) -> str:
    canonical = os.path.normcase(str(path.expanduser().resolve()))
    return hashlib.sha256(canonical.encode()).hexdigest()[:32]


def code_prompt():
    check(sys.stdin.isatty() and sys.stderr.isatty(), "Connect from a private, interactive terminal.")
    print("This computer will keep your folder code and provider authorization in the OS credential store. "
          "Only encrypted project files, including trimmed audio, are exchanged. "
          "Cloud copies remain until you remove them. Keep a separate recovery code.", file=sys.stderr)
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        return getpass.getpass("Studio folder recovery code (not your account password): ").strip()


def signatures(directory: Directory):
    directory.guard()
    # Detect new committed edits quickly. Read no audio during idle polls.
    return frozenset(p.name for p in directory.root.iterdir()
                     if p.name.endswith(".osrevision") and NAME.fullmatch(p.name))


def wait(directory, stamp, delay):
    until = time.monotonic() + delay
    while (remaining := until - time.monotonic()) > 0:
        time.sleep(min(remaining, 4))
        if signatures(directory) != stamp:
            # Coalesce nearby edit commands without starving a continuous edit.
            time.sleep(3)
            return


def report_failure(project, state):
    try:
        project.receipt(state)
    except (OSError, SyncError):
        print("Unable to update local sync status. Check permissions and free space.", file=sys.stderr)


def watch(project, remote, once, interval):
    failures = 0
    try:
        while True:
            stamp = signatures(project.folder)
            try:
                result = project.transfer(remote)
            except SyncError as exc:
                if once or not exc.retry:
                    raise
                failures += 1
                pause = max(exc.delay, min(240, 5 * (2 ** min(6, failures - 1))))
                report_failure(project, "retry")
                print(f"{exc} Retrying in at least {pause} seconds.", file=sys.stderr)
                time.sleep(pause + random.uniform(0, min(10, pause / 5)))
                continue
            failures = 0
            branches = len(result["heads"])
            print(f"Verified {result['files']} files ({result['bytes']} bytes). "
                  f"Sent {result['uploaded']}, received {result['downloaded']}. "
                  + ("Multiple versions kept. Review them in Studio." if branches > 1 else "One current version."),
                  flush=True)
            if once:
                return
            wait(project.folder, stamp, interval)
    except KeyboardInterrupt:
        report_failure(project, "stopped")
        raise
    except Exception:
        report_failure(project, "paused")
        raise


def connect_project(args, profile, directory, existing):
    if args.setup:
        check(not existing, "Disconnect the existing project before setting up this folder again.")
        local = directory.inventory()
        if not local:
            check(args.join, "Create a synced Studio folder first or use --join.")
            check(all(p.name in {".OpenStudio.lock", ".DS_Store"} for p in directory.root.iterdir()),
                  "Choose an empty directory to join a project.")
        else:
            check(MARKER in local, "Select the dedicated OpenStudio Sync subfolder.")
        code = code_prompt()
        key = Envelope(code)
        if local:
            key.marker(directory.read(MARKER))
        remote = args.adapter.connect(args, profile, setup=True)
        try:
            binding = bind(directory, remote, key, args.join)
            project = Project(directory, args.provider, key, binding)
            record = {"provider": args.provider, "code": code, "binding": binding}
            vault.put("project", profile, json.dumps(record))
        except BaseException:
            # No transfer starts before the pin and credential are both durable.
            args.adapter.disconnect(args, profile)
            raise
    else:
        check(existing, "This folder is not connected. Run --setup first.")
        key = Envelope(existing["code"])
        project = Project(directory, args.provider, key, existing["binding"])
        try:
            remote = args.adapter.connect(args, profile, setup=False)
        except Exception:
            report_failure(project, "paused")
            raise
    return project, remote


def run(args):
    check(60 <= args.interval <= 240, "Select an idle interval from 60 to 240 seconds.")
    check(not args.join or args.setup, "Use --join only during --setup.")
    path = args.folder.expanduser()
    profile = profile_id(path)
    # A removed directory must not strand credentials in the OS vault.
    directory = None if args.disconnect and not path.exists() else Directory(path)
    with directory.lock() if directory else nullcontext():
        raw = vault.get("project", profile)
        existing = parse(raw.encode()) if raw else None
        if existing:
            check(existing.get("provider") == args.provider,
                  "A different provider is attached here. Use its disconnect command first.")
        if args.disconnect:
            args.adapter.disconnect(args, profile)
            vault.remove("project", profile)
            if existing and directory:
                try:
                    project = Project(directory, args.provider, Envelope(existing["code"]), existing["binding"])
                    report_failure(project, "disconnected")
                except (OSError, SyncError):
                    print("Could not update this folder's status file.", file=sys.stderr)
            print("Local credentials removed. Existing project files were preserved.")
            return
        project, remote = connect_project(args, profile, directory, existing)
        if not args.once:
            print("Watching one working project. Ctrl+C stops syncing. Run --disconnect to forget the connection.", flush=True)
        watch(project, remote, args.once, args.interval)


def main():
    try:
        run(parser().parse_args())
        return 0
    except SyncError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("Sync stopped. Run again to resume.", file=sys.stderr)
        return 130
    except OSError:
        print("Unable to access local project storage. Check space, permissions and hard-link support.", file=sys.stderr)
        return 3
    except Exception:
        # An unexpected provider exception may contain URLs, headers or local paths.
        print("Sync paused after an unexpected response. No files were deleted. Check authorization and retry.", file=sys.stderr)
        return 4


if __name__ == "__main__":
    raise SystemExit(main())

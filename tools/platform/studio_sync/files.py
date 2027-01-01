"""Mirror file validation and exclusive local publication. No arbitrary paths."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
from typing import Iterator

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .contract import MARKER, MAX_BYTES, MAX_FILE, MAX_FILES, NAME, STATUS, UUID, SyncError, validate_name

LEDGER = ".OpenStudio.osledger"
PREFIX = b"OSPRIV01"
OVERHEAD = 36
MAX_INDEX = 256 * 1024
MAX_LEDGER = 8 * 1024 * 1024
STATUS_LIMIT = 64 * 1024
MAX_REVISIONS = 512
MAX_METADATA = 16 * 1024 * 1024


def check(ok, message="Invalid encrypted project. No existing project file was replaced.", *, retry=False):
    if not ok:
        raise SyncError(message, retry=retry)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encode(value) -> bytes:
    return json.dumps(value, separators=(",", ":"), allow_nan=False).encode()


def _fields(pairs):
    check(len(dict(pairs)) == len(pairs))
    return dict(pairs)


def parse(data: bytes) -> dict:
    try:
        value = json.loads(data.decode("utf-8"), object_pairs_hook=_fields)
        check(isinstance(value, dict))
        return value
    except (ValueError, TypeError, RecursionError):
        raise SyncError("Invalid Studio metadata.") from None


class Envelope:
    """Web Crypto OSPRIV01 as written by sync/private.ts for every <=4 MiB part."""

    def __init__(self, code: str):
        try:
            key = base64.urlsafe_b64decode(code + "=")
            if len(key) != 32 or base64.urlsafe_b64encode(key).decode().rstrip("=") != code:
                raise ValueError
        except (ValueError, UnicodeError):
            raise SyncError("Enter the 43-character folder recovery code.") from None
        self._cipher = AESGCM(key)

    def unpack(self, data: bytes) -> bytes:
        check(data.startswith(PREFIX) and len(data) > OVERHEAD)
        try:
            return self._cipher.decrypt(data[8:20], data[20:], PREFIX)
        except InvalidTag:
            raise SyncError("Wrong recovery code or damaged encrypted file. Check the original folder.") from None

    def seal(self, value: dict) -> bytes:
        nonce = os.urandom(12)
        return PREFIX + nonce + self._cipher.encrypt(nonce, encode(value), PREFIX)

    def marker(self, data: bytes) -> dict:
        check(len(data) < 4096)
        raw = parse(self.unpack(data))
        check(set(raw) == {"format", "space", "project"} and raw["format"] == "OpenStudio Sync 1")
        check(valid_id(raw["space"]) and isinstance(raw["project"], str) and 0 < len(raw["project"]) <= 512)
        return raw


def valid_id(value):
    return isinstance(value, str) and UUID.fullmatch(value)


def size_limit(name: str):
    if name == STATUS:
        return STATUS_LIMIT
    if name == LEDGER:
        return MAX_LEDGER
    validate_name(name)
    if name == MARKER:
        return 4095
    if name.endswith(".osrevision"):
        return MAX_INDEX
    return 4 * 1024 * 1024 + OVERHEAD


def bounds(items: dict[str, int]):
    check(len(items) <= MAX_FILES and sum(items.values()) <= MAX_BYTES,
          "Project directory full. Preserve this folder and start a new one.")
    revisions = [n for n in items if n.endswith(".osrevision")]
    check(len(revisions) <= MAX_REVISIONS and sum(items[n] for n in revisions) <= MAX_METADATA,
          "Revision limit reached. Preserve this folder and start a new one.")
    for name, size in items.items():
        check(type(size) is int and OVERHEAD < size <= min(MAX_FILE, size_limit(name)))


def _stamp(s: os.stat_result):
    check(stat.S_ISREG(s.st_mode) and s.st_nlink == 1, "Only ordinary, unlinked project files are supported.")
    return (s.st_dev, s.st_ino, s.st_mtime_ns, s.st_ctime_ns, s.st_size)


def _sync_dir(root):
    if os.name == "posix":
        fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


class Directory:
    def __init__(self, root: Path):
        check(root.is_dir() and not root.is_symlink(), "Select an existing local directory, without a symbolic link.")
        self.root = root.resolve(strict=True)
        self.identity = self._identity()

    def _identity(self):
        value = self.root.lstat()
        check(stat.S_ISDIR(value.st_mode), "The project directory changed.")
        return value.st_dev, value.st_ino

    def guard(self):
        check(self._identity() == self.identity, "The project directory changed. Restart the companion.")

    def path(self, name: str):
        self.guard()
        if name not in (STATUS, LEDGER):
            validate_name(name)
        return self.root / name

    @contextlib.contextmanager
    def lock(self) -> Iterator[None]:
        # This local-only lock contains no credential or project data.
        self.guard()
        fd = os.open(self.root / ".OpenStudio.lock",
                     os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
        try:
            _stamp(os.fstat(fd))
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                raise SyncError("Another companion is already using this directory.") from None
            yield
        finally:
            os.close(fd)

    def stamp(self, name: str):
        return _stamp(self.path(name).lstat())

    def inventory(self):
        self.guard()
        result = {}
        for count, file in enumerate(self.root.iterdir(), 1):
            check(count <= 2 * MAX_FILES, "Too many files. Select the dedicated project directory.")
            if file.name != MARKER and not NAME.fullmatch(file.name):
                continue
            size = _stamp(file.lstat())[-1]
            # A canceled browser worker may leave an empty reservation.
            # A manifest referring to it still waits for the real bytes.
            if not size and file.name != MARKER:
                continue
            result[file.name] = size
        bounds(result)
        return result

    def read(self, name: str) -> bytes:
        target = self.path(name)
        start = self.stamp(name)
        limit = size_limit(name)
        check(0 < start[-1] <= limit)
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        with os.fdopen(os.open(target, flags), "rb") as stream:
            check(start == _stamp(os.fstat(stream.fileno())))
            data = stream.read(limit + 1)
            check(len(data) == start[-1] and start == _stamp(os.fstat(stream.fileno())) == self.stamp(name),
                  "A local file changed during transfer.", retry=True)
        return data

    def publish(self, name: str, data: bytes):
        target = self.path(name)
        check(0 < len(data) <= size_limit(name))
        # Only local bookkeeping can be replaced. A hard link performs an
        # exclusive install of a fully flushed ciphertext file on this volume.
        fd, part = tempfile.mkstemp(dir=self.root, prefix=".studio-transfer-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            self.guard()
            if name in (LEDGER, STATUS):
                os.replace(part, target)
            else:
                try:
                    os.link(part, target)
                except FileExistsError:
                    raise SyncError("A second writer published a file. Checking both copies.", retry=True) from None
        finally:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(part)
        _sync_dir(self.root)
        stamp = self.stamp(name)
        check(self.read(name) == data and self.stamp(name) == stamp,
              "Could not verify the file written to this disk.")
        return stamp

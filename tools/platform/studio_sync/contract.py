"""The companion accepts only the immutable file dialect in web/sync/mirror.ts."""
from dataclasses import dataclass
import re
from typing import Protocol

MAX_FILES = 8193
MAX_FILE = 4194400
MAX_BYTES = 1152 * 1048576
MARKER = "OpenStudio.osmirror"
STATUS = "OpenStudio.oscloud"
UUID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")
NAME = re.compile(UUID.pattern + r"\.(?:oschunk|osrevision)")


class SyncError(Exception):
    """Safe, actionable message. Never include credentials or raw transport errors."""

    def __init__(self, message: str, *, retry: bool = False, delay: int = 0):
        super().__init__(message)
        self.retry = retry
        self.delay = delay


def validate_name(name: str) -> str:
    if not isinstance(name, str) or (name != MARKER and not NAME.fullmatch(name)):
        raise SyncError("Unexpected object in the project namespace.")
    return name


@dataclass(frozen=True)
class RemoteFile:
    size: int
    version: str


class Remote(Protocol):
    def inspect(self) -> str: ...
    def inventory(self) -> dict[str, RemoteFile]: ...
    def get(self, name: str, entry: RemoteFile) -> bytes: ...
    def put(self, name: str, data: bytes) -> None: ...

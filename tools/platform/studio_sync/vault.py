"""Explicit OS-native credential stores only. No plaintext or third-party fallback."""
import sys

from .contract import SyncError


def _store():
    try:
        if sys.platform == "darwin":
            from keyring.backends.macOS import Keyring
        elif sys.platform == "win32":
            from keyring.backends.Windows import WinVaultKeyring as Keyring
        elif sys.platform.startswith("linux"):
            from keyring.backends.SecretService import Keyring
        else:
            raise SyncError("This OS has no supported secure credential store.")
        return Keyring()
    except Exception:
        raise SyncError("Install the sync dependencies and unlock your operating system credential store.") from None


def _service(name: str) -> str:
    return "org.openstudio.working-project.v1." + name


def get(service: str, profile: str) -> str | None:
    try:
        return _store().get_password(_service(service), profile)
    except Exception:
        raise SyncError("Cannot read the OS credential store. Check access and unlock it.") from None


def put(service: str, profile: str, raw: str) -> None:
    try:
        store = _store()
        store.set_password(_service(service), profile, raw)
        if store.get_password(_service(service), profile) != raw:
            raise ValueError
    except Exception:
        raise SyncError("Could not verify a secure credential. Check your OS credential store.") from None


def remove(service: str, profile: str) -> None:
    if get(service, profile) is None:
        return
    try:
        _store().delete_password(_service(service), profile)
        if get(service, profile) is not None:
            raise ValueError
    except Exception:
        raise SyncError("Could not remove authorization. Retry after unlocking the OS credential store.") from None

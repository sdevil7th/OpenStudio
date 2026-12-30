"""Package only reviewed companion source. No home directory, caches, tokens or sessions."""
from pathlib import Path
import hashlib
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PREFIX = "tools/platform/"
FILES = ["LICENSE"] + [PREFIX + name for name in (
    "sync.py", "sync_login.py", "sync-requirements.txt", "sync-guide.md",
    "studio_sync/__init__.py", "studio_sync/contract.py", "studio_sync/files.py", "studio_sync/engine.py",
    "studio_sync/vault.py", "studio_sync/drive.py", "studio_sync/drive.md", "studio_sync/huggingface.py",
    "studio_sync/huggingface.md", "studio_sync/login.md",
)]
README = "Open tools/platform/sync-guide.md first. Install only in a dedicated Python 3.12 environment.\n"


def package(path: Path):
    contents = {"START-HERE.txt": README.encode()}
    for name in FILES:
        source = ROOT / name
        if source.is_symlink() or source.resolve() != source or not source.is_file():
            raise ValueError("Expected a regular source file in this checkout.")
        contents[name] = source.read_bytes()
    with zipfile.ZipFile(path, "x") as bundle:
        for name, payload in contents.items():
            info = zipfile.ZipInfo(name)
            info.external_attr = 0o100644 << 16
            info.create_system = 3
            bundle.writestr(info, payload, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(path) as bundle:
        if bundle.testzip() or set(bundle.namelist()) != set(contents) or any(
                bundle.read(name) != data for name, data in contents.items()):
            raise ValueError("Companion package validation failed.")
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name, sep="  ")


if __name__ == "__main__":
    package(Path(sys.argv[1]))

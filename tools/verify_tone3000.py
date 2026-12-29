"""Check the built release executable without starting the DAW or signing in."""
import argparse
import mmap
from pathlib import Path
import re
import subprocess
import tempfile


def configured_id(build_dir: Path) -> bytes:
    cache = (build_dir / 'CMakeCache.txt').read_bytes()
    matches = re.findall(rb'^OPENSTUDIO_TONE3000_CLIENT_ID_VALUE:STRING=([^\r\n]*)', cache, re.M)
    if len(matches) != 1 or not re.fullmatch(rb't3k_pub_[A-Za-z0-9_-]+', matches[0]):
        raise ValueError('Set TONE3000_PUBLISHABLE_KEY to the publishable OAuth client ID and reconfigure CMake')
    return matches[0]


def check_executable(binary: Path, expected: bytes, label: str) -> None:
    with binary.open('rb') as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as image:
        # The C++ client ID is a narrow string literal on all three platforms.
        if image.find(expected + b'\0') < 0:
            raise ValueError(f'{label} is missing the configured TONE3000 client ID. Rebuild before packaging.')


def verify(app: Path, build_dir: Path) -> None:
    expected = configured_id(build_dir)
    if app.suffix != '.app':
        check_executable(app, expected, app.name)
        return

    binary = app / 'Contents/MacOS/OpenStudio'
    arches = subprocess.check_output(['lipo', '-archs', binary], text=True).split()
    if not arches:
        raise ValueError('Could not identify the macOS executable architectures')
    if len(arches) == 1:
        check_executable(binary, expected, arches[0])
        return
    # A match in one slice of a universal app must not hide a broken second slice.
    with tempfile.TemporaryDirectory() as folder:
        for arch in arches:
            thin = Path(folder) / arch
            subprocess.run(['lipo', binary, '-thin', arch, '-output', thin], check=True)
            check_executable(thin, expected, arch)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', required=True, type=Path)
    parser.add_argument('--build-dir', required=True, type=Path)
    args = parser.parse_args()
    verify(args.app, args.build_dir)
    print('Verified the configured TONE3000 public client ID in the release executable.')

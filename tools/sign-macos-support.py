"""Sign nested support code explicitly from the inside out, never with --deep."""
import argparse
from pathlib import Path
import subprocess

MACHO = {b'\xcf\xfa\xed\xfe', b'\xfe\xed\xfa\xcf', b'\xce\xfa\xed\xfe',
         b'\xca\xfe\xba\xbe', b'\xbe\xba\xfe\xca', b'\xca\xfe\xba\xbf'}


def sign(bundle, identity, timestamp):
    children = {bundle / 'Contents/Helpers' / arch / 'OpenStudioSupport.app'
                for arch in ('arm64', 'x86_64')}
    files = []
    for path in bundle.rglob('*'):
        if path.is_file() and not path.is_symlink():
            with path.open('rb') as stream:
                if stream.read(4) in MACHO:
                    files.append(path)
    bundles = [p for p in bundle.rglob('*') if p.suffix in ('.app', '.framework') and p.is_dir() and not p.is_symlink()]
    for path in files + sorted(bundles, key=lambda p: len(p.parts), reverse=True) + [bundle]:
        # An ad-hoc PyInstaller child has no team ID for library validation.
        # Python 3.13 builds may bundle a framework or a standalone dylib.
        # Keep both launchers and all certificate-backed builds hardened.
        frameworks = path / 'Contents/Frameworks'
        library = frameworks / 'libpython3.13.dylib'
        frozen_child = path in children and (
            (frameworks / 'Python.framework').is_dir() or (library.is_file() and not library.is_symlink()))
        options = [] if identity == '-' and frozen_child else ['--options', 'runtime']
        subprocess.run(['codesign', '--force', '--timestamp' if timestamp else '--timestamp=none',
                        *options, '--sign', identity, str(path)], check=True)
    subprocess.run(['codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    parser.add_argument('--identity', required=True)
    parser.add_argument('--no-timestamp', action='store_true')
    args = parser.parse_args()
    sign(args.bundle.resolve(), args.identity, not args.no_timestamp)

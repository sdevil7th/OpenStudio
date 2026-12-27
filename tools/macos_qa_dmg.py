"""Mount a read-only qualification image outside the test's cleanup tree."""
from contextlib import contextmanager
import errno
import json
from pathlib import Path
import plistlib
import subprocess
import time


def check_support_serializers(helper, shortcut):
    """Check the actual PyInstaller resources used by both native children."""
    for name in ('support-midi.js', 'support-midi-sources.json'):
        expected = (helper / 'Contents/Resources' / name).read_bytes()
        for app in (helper, shortcut):
            contents = app / 'Contents'
            paths = [contents / 'Resources' / name]
            for arch in ('arm64', 'x86_64'):
                paths.append(contents / 'Helpers' / arch / 'OpenStudioSupport.app'
                             / 'Contents/Frameworks' / name)
            for path in paths:
                if not expected or path.read_bytes() != expected:
                    raise ValueError(f'Inconsistent Support MIDI resource in {path}')


def test_finder_support(shortcut, report, timeout=90):
    """Launch the actual shortcut via LaunchServices and require a fresh report."""
    if report.exists() or report.is_symlink():
        raise FileExistsError(f'Refusing to reuse a Finder test report: {report}')
    if not 1 <= timeout <= 300:
        raise ValueError('Invalid Finder test timeout')
    print(f'Finder test saving {report}. Check for a macOS removable drive prompt.', flush=True)
    # Killing "open -W" only kills the waiter. Use the LaunchServices handle
    # to stop our own test instance if a permission dialog remains unanswered.
    script = Path(__file__).with_name('run-macos-support-test.swift')
    result = subprocess.run(['xcrun', 'swift', str(script), str(shortcut), str(report), str(timeout)],
                            stderr=subprocess.PIPE, text=True, timeout=timeout + 90)
    if result.returncode:
        raise RuntimeError(f'Finder launch failed: {result.stderr.strip()}')
    if json.loads(report.read_text(encoding='utf-8')).get('status') != 'pass':
        raise RuntimeError('OpenStudio Support reported a failed self-test')


def _detach(device):
    # Finder and LaunchServices can briefly hold a file after open -W returns.
    for attempt in range(5):
        try:
            subprocess.run(['hdiutil', 'detach', device], check=True, timeout=60)
            return
        except subprocess.CalledProcessError as error:
            if error.returncode != errno.EBUSY or attempt == 4:
                raise
            time.sleep(2 ** attempt)


@contextmanager
def mounted_qa_dmg(image):
    # Use the actual mount reported by macOS. If detach fails, temporary
    # directory cleanup must never walk into the read-only volume.
    attached = subprocess.run(['hdiutil', 'attach', str(image.resolve()), '-nobrowse',
                               '-readonly', '-plist'], check=True, stdout=subprocess.PIPE, timeout=90)
    entities = plistlib.loads(attached.stdout)['system-entities']
    volumes = [e['mount-point'] for e in entities if e.get('mount-point')]
    device = entities[0]['dev-entry']
    try:
        if len(volumes) != 1:
            raise RuntimeError(f'Expected one mounted QA volume, found {len(volumes)}')
        yield Path(volumes[0])
    finally:
        _detach(device)

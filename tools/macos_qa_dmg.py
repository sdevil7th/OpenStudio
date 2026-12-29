"""Mount a read-only qualification image outside the test's cleanup tree."""
from contextlib import contextmanager
import errno
import json
import os
from pathlib import Path
import plistlib
import stat
import subprocess
import sys
import tempfile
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


def _finder_report_root():
    # The test runner's TMPDIR can be on removable media. LaunchServices
    # gives the child its own privacy identity and its own per-user temp root.
    staging = os.environ.get('OPENSTUDIO_FINDER_QA_TEMP')
    root = Path(staging or subprocess.check_output(
        ['/usr/bin/getconf', 'DARWIN_USER_TEMP_DIR'], text=True, timeout=10).strip())
    if not root.is_absolute():
        raise ValueError('macOS did not provide a per-user temporary directory')
    info = root.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
            or info.st_mode & 0o077 or '..' in root.parts):
        raise ValueError('Finder qualification requires a private macOS temporary directory')
    return root


def _publish_finder_report(source, report):
    # The existing --self-test command creates its own file exclusively.
    # Reject links, devices and oversized replies before copying any evidence.
    limit = 64 * 1024
    try:
        fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError as error:
        raise FileNotFoundError('OpenStudio Support exited without a Finder self-test report') from error
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_nlink != 1:
            raise ValueError('Unsafe Finder self-test report')
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Oversized Finder self-test report')
    result = json.loads(data.decode('utf-8'))
    if not isinstance(result, dict) or result.get('status') not in ('pass', 'fail'):
        raise ValueError('Invalid Finder self-test report')
    with os.fdopen(os.open(report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as output:
        output.write(data)
    if result['status'] != 'pass':
        # The mounted-package check removes its output directory on exit.
        # Keep the exception type in CI without logging paths or error text.
        lines = str(result.get('traceback', '')).splitlines()
        name = lines[-1].partition(':')[0] if lines else ''
        detail = f' ({name})' if name.isidentifier() and len(name) <= 64 else ''
        raise RuntimeError(f'OpenStudio Support reported a failed self-test{detail}')


def test_finder_support(shortcut, report, timeout=90):
    """Launch the actual shortcut via LaunchServices and require a fresh report."""
    if report.exists() or report.is_symlink():
        raise FileExistsError(f'Refusing to reuse a Finder test report: {report}')
    if not 1 <= timeout <= 300:
        raise ValueError('Invalid Finder test timeout')
    print(f'Running the Finder self-test and saving its result to {report}', flush=True)
    # Killing "open -W" only kills the waiter. Use the LaunchServices handle
    # to stop our own test instance if a permission dialog remains unanswered.
    script = Path(__file__).with_name('run-macos-support-test.swift')
    # Keep the child independent of the QA destination. Only the runner
    # needs access to the external folder that will retain the report.
    with tempfile.TemporaryDirectory(prefix='support-finder-', dir=_finder_report_root()) as private:
        source = Path(private) / 'result.json'
        result = subprocess.run(['xcrun', 'swift', str(script), str(shortcut), str(source), str(timeout)],
                                stderr=subprocess.PIPE, text=True, timeout=timeout + 90)
        if result.returncode:
            raise RuntimeError(f'Finder launch failed: {result.stderr.strip()}')
        _publish_finder_report(source, report)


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
    except BaseException:
        # A busy volume after a launch failure must not hide the actual cause.
        try:
            _detach(device)
        except Exception as cleanup:
            print(f'Could not detach QA image {device} after test failure: {cleanup}', file=sys.stderr)
        raise
    else:
        _detach(device)

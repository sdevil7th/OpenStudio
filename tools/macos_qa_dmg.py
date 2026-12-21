"""Mount a read-only qualification image outside the test's cleanup tree."""
from contextlib import contextmanager
import errno
from pathlib import Path
import plistlib
import subprocess
import time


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

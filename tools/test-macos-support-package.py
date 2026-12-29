"""Qualify universal support and its Finder launcher in a mounted, disposable DMG."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from macos_qa_dmg import check_support_serializers, mounted_qa_dmg, test_finder_support

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle', type=Path, required=True)
    parser.add_argument('--version', required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='support-dmg-qa-') as directory:
        work = Path(directory)
        stage = work / 'stage'; stage.mkdir()
        helper = stage / 'OpenStudio.app/Contents/Helpers/OpenStudioSupport.app'
        shutil.copytree(args.bundle / 'OpenStudioSupport.app', helper, symlinks=True)
        # Test the isolated layout macOS can present for a quarantined app.
        shortcut = stage / 'isolated' / 'OpenStudio Support.app'
        shutil.copytree(args.bundle / shortcut.name, shortcut, symlinks=True)
        for arch in ('arm64', 'x86_64'):
            for app in (helper, shortcut):
                subprocess.run(['lipo', str(app / 'Contents/MacOS/OpenStudioSupport'), '-verify_arch', arch], check=True)
        for app in (helper, shortcut):
            subprocess.run(['codesign', '--verify', '--deep', '--strict', str(app)], check=True)
            subprocess.run([sys.executable, str(ROOT / 'tools/validate-support-tool.py'),
                            '--bundle', str(app), '--version', args.version], check=True)
        image = work / 'support-qualification.dmg'
        subprocess.run(['hdiutil', 'create', '-srcfolder', str(stage), '-format', 'UDZO', str(image)], check=True)
        with mounted_qa_dmg(image) as mount:
            mounted_helper = mount / helper.relative_to(stage)
            mounted_shortcut = mount / shortcut.relative_to(stage)
            check_support_serializers(mounted_helper, mounted_shortcut)
            subprocess.run([sys.executable, str(ROOT / 'tools/test-packaged-support.py'), '--bundle',
                            str(mounted_helper)], check=True)
            report = work / 'finder-launch.json'
            test_finder_support(mounted_shortcut, report)
    print('PASS universal support, mounted DMG, Finder launcher, native diagnostics; main DAW not launched.')


if __name__ == '__main__':
    main()

"""Install both apps from an actual candidate DMG into a disposable test directory.

This never modifies quarantine or submits software to Apple. For a notarized
release, require the stapled ticket and assess the image and both installed apps.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from macos_qa_dmg import check_support_serializers, mounted_qa_dmg, test_finder_support

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dmg', type=Path, required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--require-notarization', action='store_true')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    summary = {'status': 'fail', 'version': args.version, 'published': False,
               'notarization': 'not_asserted', 'gatekeeper': 'not_asserted'}
    digest = hashlib.sha256()
    with args.dmg.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    summary['dmgSha256'] = digest.hexdigest()
    try:
        subprocess.run(['codesign', '--verify', '--strict', str(args.dmg)], check=True)
        if args.require_notarization:
            summary['notarization'] = 'fail'
            subprocess.run(['xcrun', 'stapler', 'validate', str(args.dmg)], check=True, timeout=90)
            summary.update(notarization='pass', gatekeeper='fail')
            subprocess.run(['spctl', '--assess', '--type', 'open', '--context',
                            'context:primary-signature', '--verbose=2', str(args.dmg)], check=True, timeout=90)
        with tempfile.TemporaryDirectory(prefix='openstudio-candidate-') as directory:
            work = Path(directory)
            with mounted_qa_dmg(args.dmg) as mount:
                install = work / 'installed'; install.mkdir()
                # Gatekeeper can translocate a single app without its siblings.
                # Require the Finder companion to run in a directory of its own.
                app = install / 'OpenStudio.app'
                shortcut = work / 'isolated' / 'OpenStudio Support.app'
                shortcut.parent.mkdir()
                for bundle in (app, shortcut):
                    subprocess.run(['ditto', str(mount / bundle.name), str(bundle)], check=True)
            helper = app / 'Contents/Helpers/OpenStudioSupport.app'
            for bundle in (app, shortcut):
                subprocess.run(['codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)
                if args.require_notarization:
                    subprocess.run(['spctl', '--assess', '--type', 'execute', '--verbose=2',
                                    str(bundle)], check=True, timeout=90)
            summary['signatureIntegrity'] = 'pass'
            if args.require_notarization:
                summary['gatekeeper'] = 'pass'
            for arch in ('arm64', 'x86_64'):
                subprocess.run(['lipo', str(app / 'Contents/MacOS/OpenStudio'),
                                '-verify_arch', arch], check=True)
            for tool in ('release_build_policy.py', 'validate-support-tool.py'):
                subprocess.run([sys.executable, str(ROOT / 'tools' / tool), '--bundle',
                                str(app), '--version', args.version], check=True)
            subprocess.run([sys.executable, str(ROOT / 'tools/validate-support-tool.py'),
                            '--bundle', str(shortcut), '--version', args.version], check=True)
            check_support_serializers(helper, shortcut)
            summary['supportSerializers'] = 'pass'
            lifecycle = args.output.resolve() / 'window-lifecycle.json'
            subprocess.run(['pwsh', '-NoProfile', '-File', str(ROOT / 'tools/run-window-lifecycle-smoke.ps1'),
                            '-AppPath', str(app / 'Contents/MacOS/OpenStudio'), '-ReportPath',
                            str(lifecycle), '-TimeoutSeconds', '180'], check=True, timeout=240)
            summary['installedLifecycle'] = 'pass'
            subprocess.run([sys.executable, str(ROOT / 'tools/test-packaged-support.py'),
                            '--bundle', str(helper)], check=True, timeout=300)
            summary.update(frozenSupport='pass', finderSupport='fail')
            report = args.output.resolve() / 'finder-support.json'
            test_finder_support(shortcut, report)
            summary.update(status='pass', finderSupport='pass')
    except Exception as error:
        summary['reason'] = str(error)
        raise
    finally:
        (args.output / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')


if __name__ == '__main__':
    main()

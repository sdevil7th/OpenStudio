import errno
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest import mock

from tools import macos_qa_dmg


class SupportResourceTests(unittest.TestCase):
    def test_stale_native_child_cannot_pass_with_a_current_launcher(self):
        with tempfile.TemporaryDirectory() as directory:
            apps = [Path(directory) / name for name in ('embedded', 'standalone')]
            paths = []
            for app in apps:
                contents = app / 'Contents'
                folders = [contents / 'Resources']
                for arch in ('arm64', 'x86_64'):
                    folders.append(contents / 'Helpers' / arch / 'OpenStudioSupport.app'
                                   / 'Contents/Frameworks')
                for folder in folders:
                    folder.mkdir(parents=True)
                    for name in ('support-midi.js', 'support-midi-sources.json'):
                        path = folder / name
                        path.write_bytes(name.encode())
                        paths.append(path)
            macos_qa_dmg.check_support_serializers(*apps)
            for path in paths:
                with self.subTest(path=path):
                    path.write_bytes(b'old')
                    with self.assertRaisesRegex(ValueError, 'Inconsistent Support MIDI'):
                        macos_qa_dmg.check_support_serializers(*apps)
                    path.write_bytes(path.name.encode())


class FinderTests(unittest.TestCase):
    def test_requires_a_new_successful_report_and_never_overwrites_evidence(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            report = Path(directory) / 'finder.json'
            shortcut = Path(directory) / 'OpenStudio Support.app'
            run.return_value = subprocess.CompletedProcess([], 0, stderr='')
            with self.assertRaises(FileNotFoundError):
                macos_qa_dmg.test_finder_support(shortcut, report)
            self.assertEqual(run.call_args.args[0][-3:], [str(shortcut), str(report), '90'])
            report.write_text('{"status":"pass"}')
            with self.assertRaises(FileExistsError):
                macos_qa_dmg.test_finder_support(shortcut, report)
            self.assertEqual(run.call_count, 1)
            report.unlink()
            for status in ('fail', 'pass'):
                def launch(*args, **kwargs):
                    report.write_text('{"status":"' + status + '"}')
                    return subprocess.CompletedProcess([], 0, stderr='')
                run.side_effect = launch
                if status == 'fail':
                    with self.assertRaisesRegex(RuntimeError, 'failed self-test'):
                        macos_qa_dmg.test_finder_support(shortcut, report)
                else:
                    macos_qa_dmg.test_finder_support(shortcut, report)
                report.unlink()

    def test_launcher_diagnostic_is_preserved_on_timeout(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            run.return_value = subprocess.CompletedProcess([], 1, stderr='Support timed out. Check removable drive access.')
            with self.assertRaisesRegex(RuntimeError, 'removable drive'):
                macos_qa_dmg.test_finder_support(Path('OpenStudio Support.app'), Path(directory) / 'report.json')


class MountedImageTests(unittest.TestCase):
    def setUp(self):
        run = mock.patch.object(macos_qa_dmg.subprocess, 'run')
        sleep = mock.patch.object(macos_qa_dmg.time, 'sleep')
        self.run = run.start()
        self.sleep = sleep.start()
        self.addCleanup(run.stop)
        self.addCleanup(sleep.stop)
        self.image = Path('test image.dmg')
        self.volume = '/Volumes/Test Image 2'
        self.entities = [{'dev-entry': '/dev/disk42'},
                         {'dev-entry': '/dev/disk43s1', 'mount-point': self.volume}]

    def attach(self):
        return subprocess.CompletedProcess([], 0, stdout=plistlib.dumps({'system-entities': self.entities}))

    def test_busy_volume_is_retried_without_repeating_the_test(self):
        self.run.side_effect = [self.attach(), subprocess.CalledProcessError(errno.EBUSY, 'detach'), None]
        with macos_qa_dmg.mounted_qa_dmg(self.image) as mount:
            self.assertEqual(mount, Path(self.volume))
        self.assertIn('-readonly', self.run.call_args_list[0].args[0])
        self.sleep.assert_called_once_with(1)
        self.assertEqual([c.args[0] for c in self.run.call_args_list[1:]],
                         [['hdiutil', 'detach', '/dev/disk42']] * 2)

    def test_persistent_busy_and_other_errors_propagate(self):
        for error, attempts in ((errno.EBUSY, 5), (errno.EPERM, 1)):
            with self.subTest(error=error):
                self.run.reset_mock()
                self.run.side_effect = [self.attach()] + [subprocess.CalledProcessError(error, 'detach')] * attempts
                with self.assertRaises(subprocess.CalledProcessError) as raised:
                    with macos_qa_dmg.mounted_qa_dmg(self.image):
                        pass
                self.assertEqual(raised.exception.returncode, error)
                self.assertEqual(self.run.call_count, 1 + attempts)

    def test_ambiguous_image_is_detached_and_rejected(self):
        self.entities.append({'dev-entry': '/dev/disk43s2', 'mount-point': '/Volumes/Extra'})
        self.run.side_effect = [self.attach(), None]
        with self.assertRaisesRegex(RuntimeError, 'Expected one'):
            with macos_qa_dmg.mounted_qa_dmg(self.image):
                self.fail('An ambiguous mount reached the test')
        self.assertEqual(self.run.call_args.args[0], ['hdiutil', 'detach', '/dev/disk42'])

    def test_qualification_failure_survives_cleanup(self):
        self.run.side_effect = [self.attach(), None]
        with self.assertRaisesRegex(ValueError, 'invalid bundle'):
            with macos_qa_dmg.mounted_qa_dmg(self.image):
                raise ValueError('invalid bundle')
        self.assertEqual(self.run.call_args.args[0], ['hdiutil', 'detach', '/dev/disk42'])

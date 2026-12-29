import errno
import os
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


@unittest.skipUnless(os.name == 'posix', 'macOS report ownership and link checks require POSIX')
class FinderTests(unittest.TestCase):
    def setUp(self):
        environ = mock.patch.dict(os.environ)
        environ.start()
        self.addCleanup(environ.stop)
        os.environ.pop('OPENSTUDIO_FINDER_QA_TEMP', None)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.private = Path(directory.name)
        getconf = mock.patch.object(macos_qa_dmg.subprocess, 'check_output',
                                    return_value=f'{self.private}/\n')
        self.getconf = getconf.start()
        self.addCleanup(getconf.stop)

    def test_requires_a_new_successful_report_and_never_overwrites_evidence(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            report = Path(directory) / 'finder.json'
            shortcut = Path(directory) / 'OpenStudio Support.app'
            run.return_value = subprocess.CompletedProcess([], 0, stderr='')
            with self.assertRaisesRegex(FileNotFoundError, 'without a Finder self-test report'):
                macos_qa_dmg.test_finder_support(shortcut, report)
            self.getconf.assert_called_once_with(['/usr/bin/getconf', 'DARWIN_USER_TEMP_DIR'],
                                                text=True, timeout=10)
            command = run.call_args.args[0]
            self.assertEqual((command[-3], command[-1]), (str(shortcut), '90'))
            self.assertNotIn(str(report), command)
            self.assertEqual(list(self.private.iterdir()), [])
            report.write_text('{"status":"pass"}')
            with self.assertRaises(FileExistsError):
                macos_qa_dmg.test_finder_support(shortcut, report)
            self.assertEqual(run.call_count, 1)
            report.unlink()
            for status in ('fail', 'pass'):
                content = '{"status":"' + status + '", "detail":"unchanged"}'
                def launch(command, **kwargs):
                    source = Path(command[-2])
                    self.assertEqual(source.parent.parent, self.private)
                    self.assertEqual(source.parent.stat().st_mode & 0o777, 0o700)
                    self.assertFalse(source.exists())
                    self.assertFalse(report.exists())
                    source.write_text(content)
                    return subprocess.CompletedProcess([], 0, stderr='')
                run.side_effect = launch
                if status == 'fail':
                    with self.assertRaisesRegex(RuntimeError, 'failed self-test'):
                        macos_qa_dmg.test_finder_support(shortcut, report)
                else:
                    macos_qa_dmg.test_finder_support(shortcut, report)
                self.assertEqual(report.read_text(), content)
                self.assertEqual(report.stat().st_mode & 0o077, 0)
                self.assertEqual(list(self.private.iterdir()), [])
                report.unlink()

    def test_refuses_a_shared_staging_root_before_launch(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            self.private.chmod(0o755)
            with self.assertRaisesRegex(ValueError, 'private macOS'):
                macos_qa_dmg.test_finder_support(Path('OpenStudio Support.app'), Path(directory) / 'report.json')
            run.assert_not_called()

    def test_dedicated_fixture_directory_must_also_be_private(self):
        with mock.patch.dict(os.environ, OPENSTUDIO_FINDER_QA_TEMP=str(self.private)):
            self.assertEqual(macos_qa_dmg._finder_report_root(), self.private)
            self.getconf.assert_not_called()
            self.private.chmod(0o755)
            with self.assertRaisesRegex(ValueError, 'private macOS'):
                macos_qa_dmg._finder_report_root()

    def test_failure_keeps_exception_type_without_printing_paths(self):
        source = self.private / 'source.json'
        report = self.private / 'report.json'
        source.write_text('{"status":"fail","traceback":"PermissionError: /private/session"}')
        with self.assertRaises(RuntimeError) as raised:
            macos_qa_dmg._publish_finder_report(source, report)
        self.assertIn('PermissionError', str(raised.exception))
        self.assertNotIn('/private', str(raised.exception))
        self.assertEqual(source.read_bytes(), report.read_bytes())

    def test_refuses_late_destination_collision_and_unsafe_replies(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            target = Path(directory) / 'other.json'
            target.write_text('{"status":"pass"}')
            for case in ('symlink', 'hardlink', 'oversized', 'invalid', 'collision'):
                with self.subTest(case=case):
                    report = Path(directory) / case
                    def launch(command, **kwargs):
                        source = Path(command[-2])
                        if case == 'symlink':
                            source.symlink_to(target)
                        elif case == 'hardlink':
                            os.link(target, source)
                        elif case == 'oversized':
                            source.write_text(target.read_text() + ' ' * 65536)
                        elif case == 'invalid':
                            source.write_text('{}')
                        else:
                            source.write_text(target.read_text())
                            report.write_text('existing evidence')
                        return subprocess.CompletedProcess([], 0, stderr='')
                    run.side_effect = launch
                    with self.assertRaises((OSError, ValueError)):
                        macos_qa_dmg.test_finder_support(Path('OpenStudio Support.app'), report)
                    if case == 'collision':
                        self.assertEqual(report.read_text(), 'existing evidence')
                    else:
                        self.assertFalse(report.exists())
                    self.assertEqual(list(self.private.iterdir()), [])

    def test_launcher_diagnostic_is_preserved_on_timeout(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(macos_qa_dmg.subprocess, 'run') as run:
            run.return_value = subprocess.CompletedProcess([], 1, stderr='Support timed out. Check the desktop.')
            with self.assertRaisesRegex(RuntimeError, 'Check the desktop'):
                macos_qa_dmg.test_finder_support(Path('OpenStudio Support.app'), Path(directory) / 'report.json')
            self.assertEqual(list(self.private.iterdir()), [])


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

    def test_launch_timeout_survives_a_busy_image(self):
        self.run.side_effect = [self.attach()] + [subprocess.CalledProcessError(errno.EBUSY, 'detach')] * 5
        with mock.patch.object(macos_qa_dmg.sys, 'stderr') as diagnostics:
            with self.assertRaisesRegex(RuntimeError, 'Finder timeout'):
                with macos_qa_dmg.mounted_qa_dmg(self.image):
                    raise RuntimeError('Finder timeout')
            self.assertIn('/dev/disk42', str(diagnostics.write.call_args_list))
        self.assertEqual(self.run.call_count, 6)

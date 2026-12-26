"""Local Debug signing contracts. The disposable macOS fixture is never run."""
import importlib.util
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("macos_debug", ROOT / "tools/finalize-macos-debug.py")
macos_debug = importlib.util.module_from_spec(spec)
spec.loader.exec_module(macos_debug)
FINGERPRINT = "0123456789abcdef" * 2 + "01234567"


class DebugFrontendRefreshTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="OpenStudio frontend ")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.app = root / "Debug/OpenStudio.app"
        self.frontend = root / "frontend/dist"
        self.target = self.app / "Contents/Resources/webui"
        self.identity = self.target.parent / "OpenStudio.build-identity.json"
        for directory in (self.frontend, self.target):
            (directory / "assets").mkdir(parents=True)
            (directory / "index.html").write_bytes(b"<script src='assets/main.js'></script>")
            (directory / "assets/main.js").write_bytes(b"original")
        self.identity.write_bytes(b'{"configuration":"Debug"}')

    def refresh(self):
        macos_debug.refresh_frontend(self.app, self.frontend, "0.0.1")

    def test_frontend_only_change_replaces_stale_assets_and_refreshes_identity(self):
        (self.frontend / "assets/main.js").write_bytes(b"modified")
        stale = self.target / "assets/obsolete.js"
        stale.write_bytes(b"old chunk")
        with mock.patch.object(macos_debug.subprocess, "run") as run:
            self.refresh()
            self.assertFalse(stale.exists())
            self.assertEqual((self.target / "assets/main.js").read_bytes(), b"modified")
            run.assert_called_once()
            command = run.call_args.args[0]
            self.assertEqual(Path(command[1]).name, "build-symbols.py")
            self.assertIn("identity", command)
            for flag, value in (("--app", str(self.app)), ("--version", "0.0.1"), ("--configuration", "Debug")):
                self.assertEqual(command[command.index(flag) + 1], value)
            self.assertTrue(run.call_args.kwargs["check"])

    def test_unchanged_frontend_preserves_files_and_build_identity(self):
        tracked = [self.target / "assets/main.js", self.target / "index.html", self.identity]
        before = [file.stat() for file in tracked]
        with mock.patch.object(macos_debug.subprocess, "run") as run:
            self.refresh()
            run.assert_not_called()
        for file, previous in zip(tracked, before):
            self.assertEqual(file.stat().st_ino, previous.st_ino)
            self.assertEqual(file.stat().st_mtime_ns, previous.st_mtime_ns)

    def test_missing_identity_is_rebuilt_even_when_the_assets_match(self):
        self.identity.unlink()
        with mock.patch.object(macos_debug.subprocess, "run") as run:
            self.refresh()
            run.assert_called_once()

    def test_failed_identity_preserves_previous_assets_and_retry_refreshes(self):
        (self.frontend / "assets/main.js").write_bytes(b"modified")
        old_identity = self.identity.read_bytes()

        def fail_during_write(command, **kwargs):
            self.assertEqual((self.target / "assets/main.js").read_bytes(), b"modified")
            self.identity.write_bytes(b'{"truncated":')
            raise subprocess.CalledProcessError(1, command)

        with mock.patch.object(macos_debug.subprocess, "run", side_effect=fail_during_write):
            with self.assertRaises(subprocess.CalledProcessError):
                self.refresh()
        self.assertEqual((self.target / "assets/main.js").read_bytes(), b"original")
        self.assertEqual(self.identity.read_bytes(), old_identity)
        with mock.patch.object(macos_debug.subprocess, "run") as run:
            self.refresh()
            run.assert_called_once()
        self.assertEqual((self.target / "assets/main.js").read_bytes(), b"modified")

    def test_failed_first_refresh_does_not_leave_unverified_assets(self):
        shutil.rmtree(self.target)
        self.identity.unlink()
        with mock.patch.object(macos_debug.subprocess, "run", side_effect=OSError("identity unavailable")):
            with self.assertRaises(OSError):
                self.refresh()
        self.assertFalse(self.target.exists())
        self.assertFalse(self.identity.exists())


class DebugSigningTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="OpenStudio signing ")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.app = root / "Debug/OpenStudio.app"
        self.binary = self.app / "Contents/MacOS/OpenStudio"
        self.helper = self.app / "Contents/Helpers/OpenStudioUpdateInstaller"
        self.resources = self.app / "Contents/Resources"
        self.frontend = root / "frontend/dist"
        for path in (self.binary.parent, self.helper.parent, self.resources, self.frontend):
            path.mkdir(parents=True)
        for binary in (self.binary, self.helper):
            binary.touch(mode=0o755)
        (self.app / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": "org.openstudio.debug-signing-fixture",
            "CFBundleExecutable": "OpenStudio", "CFBundlePackageType": "APPL",
            "CFBundleVersion": "1", "CFBundleShortVersionString": "0.0.1",
        }))
        (self.frontend / "index.html").write_text("<html></html>", encoding="utf-8")
        refresh = mock.patch.object(macos_debug, "refresh_frontend", return_value=None)
        self.refresh = refresh.start()
        self.addCleanup(refresh.stop)

    def finalize(self, identity=""):
        macos_debug.finalize(self.app, self.frontend, identity, "0.0.1")

    def test_helper_is_signed_before_bundle_for_both_identity_modes(self):
        for identity in ("", FINGERPRINT):
            signed = set()
            with self.subTest(identity=identity), \
                    mock.patch.object(macos_debug, "matches", side_effect=lambda path, key: (path, key) in signed), \
                    mock.patch.object(macos_debug, "sign", side_effect=lambda path, key: signed.add((path, key))) as sign:
                self.finalize(identity)
                self.assertEqual(sign.call_args_list, [mock.call(self.helper, identity), mock.call(self.app, identity)])
                self.refresh.assert_called_with(self.app, self.frontend, "0.0.1")

    def test_matching_signature_is_preserved(self):
        with mock.patch.object(macos_debug, "matches", return_value=True) as matches, \
                mock.patch.object(macos_debug, "sign") as sign:
            self.finalize(FINGERPRINT)
            matches.assert_any_call(self.helper, FINGERPRINT)
            matches.assert_any_call(self.app, FINGERPRINT)
            sign.assert_not_called()

    def test_identity_must_be_an_exact_fingerprint_or_empty(self):
        with mock.patch.object(macos_debug, "matches", return_value=True), \
                mock.patch.object(macos_debug, "sign") as sign:
            for invalid in ("-", "Apple Development", "f" * 39, "f" * 41, "x" * 40):
                with self.subTest(identity=invalid), self.assertRaises(ValueError):
                    self.finalize(invalid)
            sign.assert_not_called()

    def test_release_bundle_is_refused_before_frontend_or_signing_changes(self):
        release = self.app.parent.parent / "Release"
        self.app.parent.rename(release)
        self.app = release / self.app.name
        with mock.patch.object(macos_debug, "sign") as sign, self.assertRaises(ValueError):
            self.finalize(FINGERPRINT)
        self.refresh.assert_not_called()
        sign.assert_not_called()

    @unittest.skipIf(sys.platform == "win32", "POSIX directory symlink fixture")
    def test_debug_alias_cannot_change_a_release_bundle(self):
        release = self.app.parent.parent / "Release"
        self.app.parent.rename(release)
        self.app.parent.symlink_to(release, target_is_directory=True)
        with mock.patch.object(macos_debug, "sign") as sign, self.assertRaises(ValueError):
            self.finalize(FINGERPRINT)
        self.refresh.assert_not_called()
        sign.assert_not_called()

    def test_explicit_identity_uses_inline_requirement_not_a_filename(self):
        with mock.patch.object(macos_debug.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertTrue(macos_debug.matches(self.app, FINGERPRINT))
            command = run.call_args.args[0]
            for flag in ("--verify", "--deep", "--strict"):
                self.assertIn(flag, command)
            # codesign treats the requirement as a filename unless it starts with '='.
            requirement = f'=certificate leaf = H"{FINGERPRINT}"'
            if "-R" in command:
                self.assertEqual(command[command.index("-R") + 1], requirement)
            else:
                self.assertIn("-R" + requirement, command)

    def test_explicit_signing_error_never_falls_back_to_ad_hoc(self):
        with mock.patch.object(macos_debug, "matches", return_value=False), \
                mock.patch.object(macos_debug, "sign", side_effect=RuntimeError("signing failed")) as sign:
            with self.assertRaises(RuntimeError):
                self.finalize(FINGERPRINT)
            sign.assert_called_once_with(self.helper, FINGERPRINT)

    def test_successful_command_with_unverified_app_fails_closed(self):
        with mock.patch.object(macos_debug, "matches", side_effect=lambda path, key: path == self.helper), \
                mock.patch.object(macos_debug, "sign") as sign:
            with self.assertRaises((ValueError, RuntimeError)):
                self.finalize(FINGERPRINT)
            sign.assert_called_once_with(self.app, FINGERPRINT)

    def test_unverified_helper_stops_before_signing_the_app(self):
        with mock.patch.object(macos_debug, "matches", return_value=False), \
                mock.patch.object(macos_debug, "sign") as sign:
            with self.assertRaises((ValueError, RuntimeError)):
                self.finalize(FINGERPRINT)
            sign.assert_called_once_with(self.helper, FINGERPRINT)

    @unittest.skipUnless(sys.platform == "darwin", "Requires macOS clang and codesign")
    def test_disposable_app_reseals_changed_resource_without_resigning_unchanged_code(self):
        subprocess.run(["/usr/bin/clang", "-x", "c", "-Wl,-no_adhoc_codesign", "-", "-o", str(self.binary)],
                       input=b"int main(void) { return 0; }\n", check=True)
        shutil.copy2(self.binary, self.helper)
        resource = self.resources / "fixture.txt"
        resource.write_text("original", encoding="utf-8")
        verify = ["/usr/bin/codesign", "--verify", "--strict", "--deep", str(self.app)]
        with mock.patch.object(macos_debug, "sign", wraps=macos_debug.sign) as sign:
            self.finalize()
            self.assertEqual(sign.call_args_list, [mock.call(self.helper, ""), mock.call(self.app, "")])
            subprocess.run(verify, check=True)
            sign.reset_mock()
            self.finalize()
            sign.assert_not_called()
            resource.write_text("updated", encoding="utf-8")
            self.assertNotEqual(subprocess.run(verify, capture_output=True).returncode, 0)
            self.finalize()
            sign.assert_called_once_with(self.app, "")
            subprocess.run(verify, check=True)

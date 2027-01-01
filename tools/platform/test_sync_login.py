"""Inactive login exports only. Never install or start a desktop service here."""
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import sync
import sync_login as login
from studio_sync.contract import MARKER, SyncError
from studio_sync.files import Envelope, LEDGER, digest


@unittest.skipUnless(sys.platform in ("darwin", "linux"), "Desktop service definitions only")
class LoginTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.stage = base / "My exports"
        self.stage.mkdir(mode=0o700)
        self.project = base / ('Studio %h & "Take" $' + '{HOME} 短 \\ literal ; &')
        self.project.mkdir()
        prefix = base / 'venv %i $CHOSEN "quoted"'
        (prefix / "bin").mkdir(parents=True)
        (prefix / "pyvenv.cfg").write_text("include-system-site-packages = false\n")
        self.python = prefix / "bin" / "python"
        self.python.symlink_to(sys.executable)
        self.enterContext(patch.object(sys, "prefix", str(prefix)))
        self.enterContext(patch.object(sys, "executable", str(self.python)))
        self.enterContext(patch.object(os, "geteuid", return_value=501))
        self.code = secrets.token_urlsafe(32)
        key = Envelope(self.code)
        self.profile = sync.profile_id(self.project)
        space = "12345678-1111-2222-3333-444444444444"
        self.marker = key.seal({"format":"OpenStudio Sync 1", "space":space, "project":"PRIVATE_TITLE"})
        binding = {"marker": digest(self.marker), "space":space, "identity":digest(b"private-identity")}
        self.record = {"provider":"google", "code":self.code, "binding":binding}
        ledger = {"objects":{MARKER:{"sha":binding["marker"]}}, "space":space, "identity":binding["identity"]}
        (self.project / MARKER).write_bytes(self.marker)
        (self.project / LEDGER).write_bytes(key.seal(ledger))
        self.secret = "GOOGLE_REFRESH_OR_HF_S3_CREDENTIAL"
        self.vault = {("project", self.profile):json.dumps(self.record), ("google", self.profile):self.secret}
        self.enterContext(patch.object(login.vault, "get", side_effect=lambda s, p:self.vault.get((s, p))))
        self.enterContext(patch.object(login.vault, "put", side_effect=AssertionError))
        self.enterContext(patch.object(login.vault, "remove", side_effect=AssertionError))

    def generate(self, platform, provider="google"):
        with patch.object(sys, "platform", platform):
            return login.export(provider, self.project, self.stage, 160)

    def assert_safe(self, exported):
        self.assertEqual(exported.stat().st_mode & 0o777, 0o600)
        self.assertEqual(exported.suffix, ".export")
        data = exported.read_bytes()
        for hidden in (self.secret, self.code, "PRIVATE_TITLE", "--setup", "--disconnect", "--client-json",
                       "--join", "--bucket", "--revoke-google", "--once"):
            self.assertNotIn(hidden.encode(), data)

    def assert_argv(self, args, provider):
        self.assertEqual(args[:5], [str(self.python), "-B", "-E", "-s", str(Path(sync.__file__).resolve())])
        parsed = sync.parser().parse_args(args[5:])
        self.assertEqual(parsed.folder, self.project)
        self.assertEqual(parsed.provider, provider)
        self.assertEqual(parsed.interval, 160)
        self.assertFalse(any([parsed.setup, parsed.disconnect, parsed.join, parsed.once]))

    def test_launchd_inactive_login_agent_and_native_lint(self):
        result = self.generate("darwin")
        self.assert_safe(result)
        definition = plistlib.loads(result.read_bytes())
        self.assertEqual(definition["Label"] + ".plist.export", result.name)
        self.assertTrue(definition["RunAtLoad"])
        self.assertFalse(definition["KeepAlive"])
        self.assertEqual(definition["Program"], str(self.python))
        self.assert_argv(definition["ProgramArguments"], "google")
        if sys.platform == "darwin":
            subprocess.run(["/usr/bin/plutil", "-lint", "--", str(result)], check=True, capture_output=True)

    def test_systemd_literal_arguments_only(self):
        self.record["provider"] = "huggingface"
        self.vault["project", self.profile] = json.dumps(self.record)
        self.vault["huggingface", self.profile] = self.secret
        result = self.generate("linux", "huggingface")
        self.assert_safe(result)
        lines = result.read_text().splitlines()
        self.assertIn("Restart=no", lines)
        self.assertIn("WantedBy=default.target", lines)
        commands = [line for line in lines if line.startswith("Exec")]
        self.assertEqual(len(commands), 1)
        command = commands[0].removeprefix("ExecStart=")
        self.assertIn("%%h", command)
        self.assertIn("%%i", command)
        self.assertTrue(command.startswith('":/'))
        tokens = re.findall(r'"(?:[^"\\]|\\.)*"', command)
        self.assertEqual(" ".join(tokens), command)
        args = [json.loads(arg).replace("%%", "%") for arg in tokens]
        args[0] = args[0].removeprefix(":")
        self.assert_argv(args, "huggingface")

    def test_require_verified_project(self):
        with self.assertRaises(SyncError):
            self.generate("darwin", "huggingface")
        del self.vault["google", self.profile]
        with self.assertRaises(SyncError):
            self.generate("darwin")
        self.vault["google", self.profile] = self.secret
        (self.project / MARKER).write_bytes(self.marker[:-2] + b"no")
        with self.assertRaises(SyncError):
            self.generate("linux")
        (self.project / MARKER).write_bytes(self.marker)
        (self.project / LEDGER).unlink()
        with self.assertRaises(SyncError):
            self.generate("linux")
        self.vault.clear()
        with self.assertRaises(SyncError):
            self.generate("darwin")
        self.assertEqual(list(self.stage.iterdir()), [])

    def test_no_overwrite_and_no_symbolic_links(self):
        original = self.generate("darwin")
        content = original.read_bytes()
        with self.assertRaises(SyncError):
            self.generate("darwin")
        self.assertEqual(original.read_bytes(), content)
        original.unlink()
        original.symlink_to(self.project / MARKER)
        with self.assertRaises(SyncError):
            self.generate("darwin")
        self.assertEqual((self.project / MARKER).read_bytes(), self.marker)
        link = self.stage / "stage-link"
        link.symlink_to(self.stage)
        for forbidden in (link, self.project):
            with self.assertRaises(SyncError):
                login.export("google", self.project, forbidden, 180)
        self.stage.chmod(0o777)
        with self.assertRaises(SyncError):
            self.generate("linux")
        self.stage.chmod(0o700)

    def test_reject_command_injection_untrusted_options_root_and_wrong_interpreter(self):
        invalid = self.stage / "oops\nExecStart=false"
        invalid.mkdir()
        for field in ("--setup", "--run", "--install", "--user", "--interval", "--fold"):
            with self.subTest(field=field), patch.object(sys, "argv", ["sync_login.py", "google",
                    "--folder", str(self.project), "--export-dir", str(self.stage), field]), patch("sys.stderr"):
                with self.assertRaises(SystemExit):
                    login.main()
        with self.assertRaises(SyncError):
            login.export("google", invalid, self.stage, 180)
        with self.assertRaises(SyncError):
            login.export("google", self.project, self.stage, 30)
        with patch.object(os, "geteuid", return_value=0), self.assertRaises(SyncError):
            self.generate("darwin")
        with patch.object(sys, "prefix", sys.base_prefix), self.assertRaises(SyncError):
            self.generate("linux")
        self.assertEqual(list(self.stage.iterdir()), [invalid])

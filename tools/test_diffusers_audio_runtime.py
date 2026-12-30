"""Hermetic controls for the Mac dependency installer. Never install or download here."""
from __future__ import annotations

from contextlib import redirect_stderr
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

import diffusers_audio_runtime as runtime


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="Audio runtime – ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.slot = self.root / ("env-" + "1d" * 16)
        self.prefix = self.slot / "venv"
        self.base = self.slot / "python"
        self.cache = self.root / "setup-cache"
        self.prefix.mkdir(parents=True)
        self.base.mkdir()
        self.artifact = runtime.Artifact("test.whl", 4, hashlib.sha256(b"test").hexdigest(),
                                         "https://files.pythonhosted.org/packages/test.whl")

    def test_lock_has_exact_apple_silicon_artifacts(self):
        self.assertEqual(len(runtime.LOCK), 55)
        self.assertEqual(len(runtime.WHEELS.strip().splitlines()), len(runtime.LOCK))
        self.assertEqual(sum(a.size for a in runtime.LOCK.values()), 133790595)
        self.assertEqual(sum(a.size for k, a in runtime.LOCK.items()
                             if k in runtime.DOWNLOADER or k == "pip"), 8037838)
        self.assertIn("-2-cp311-", runtime.LOCK["torch"].filename)
        self.assertIn("macosx_14_0_arm64", runtime.LOCK["numpy"].filename)
        self.assertIn("arm64", runtime.LOCK["soundfile"].filename)
        for item in runtime.LOCK.values():
            self.assertRegex(item.url, r"^https://files\.pythonhosted\.org/packages/[0-9a-f]{2}/[0-9a-f]{2}/[0-9a-f]{60}/")
            self.assertRegex(item.filename, r"-(?:any|macosx_\d+_\d+_(arm64|universal2))\.whl$")
            self.assertRegex(item.digest, r"^[a-f0-9]{64}$")
        # The Mac installer owns its source pin. Other platforms can run
        # the shared pipeline with a different Diffusers wheel.
        revision = "7643c4826609c47755e3da0e5b768e8070468f49"
        self.assertEqual(runtime.REVISION, revision)
        self.assertEqual(runtime.SOURCE, runtime.Artifact(
            f"diffusers-{revision}.zip", 14521021,
            "c5d0fe4d680db5d4c611e9af061697cdd0bd4e25e944ccc00bb68c0892b3aadb",
            f"https://codeload.github.com/huggingface/diffusers/zip/{revision}"))

    @patch.object(runtime.platform, "mac_ver", return_value=("14.0", "", "arm64"))
    @patch.object(runtime.platform, "machine", return_value="arm64")
    @patch.object(sys, "platform", "darwin")
    def test_legacy_compatibility_is_separate_from_provisioning(self, machine, mac):
        for version in [(3, 9, 6), (3, 13, 0)]:
            with patch.object(sys, "version_info", version), self.assertRaisesRegex(runtime.SetupError, "3.10"):
                runtime.check_platform(False)
        for version in [(3, 10, 0), (3, 11, 14), (3, 12, 13)]:
            with patch.object(sys, "version_info", version):
                runtime.check_platform(False)
                with self.assertRaisesRegex(runtime.SetupError, "3.11.15"):
                    runtime.check_platform(True)
        with patch.object(sys, "version_info", runtime.VERSION):
            runtime.check_platform(True)
            mac.return_value = ("13.5", "", "arm64")
            runtime.check_platform(False)
            with self.assertRaisesRegex(runtime.SetupError, "macOS 14"):
                runtime.check_platform(True)
            machine.return_value = "x86_64"
            with self.assertRaisesRegex(runtime.SetupError, "Apple Silicon"):
                runtime.check_platform(False)

    def test_system_and_other_tool_environments_are_never_install_targets(self):
        for prefix, base, cache in [(self.root, self.root, self.cache),
                                    (self.prefix, self.root, self.cache),
                                    (self.slot / "stem", self.base, self.cache),
                                    (self.prefix, self.base, self.slot / "setup-cache"),
                                    (self.prefix, self.base, Path("setup-cache"))]:
            with self.assertRaises(runtime.SetupError):
                runtime.cache_dir(prefix, base, cache)
        self.assertFalse(self.cache.exists())
        self.assertEqual(runtime.cache_dir(self.prefix, self.base, self.cache),
                         self.cache / "python-packages-v1")

    def test_system_site_packages_are_rejected(self):
        exe = self.prefix / "bin/python3"
        exe.parent.mkdir()
        exe.touch()
        (self.prefix / "pyvenv.cfg").write_text("include-system-site-packages = true\n", "utf8")
        with patch.multiple(sys, prefix=str(self.prefix), executable=str(exe), base_prefix=str(self.base),
                            flags=Mock(isolated=True)), patch.object(runtime.site, "ENABLE_USER_SITE", False):
            with self.assertRaisesRegex(runtime.SetupError, "isolated"):
                runtime.check_venv()

    def response(self, data):
        response = io.BytesIO(data)
        response.status = 200
        response.geturl = lambda: self.artifact.url
        return response

    def test_corrupt_or_truncated_download_is_not_published(self):
        dest = self.root / self.artifact.filename
        for data in (b"tes", b"junk", b"test123"):
            with patch.object(runtime.urllib.request, "urlopen", return_value=self.response(data)):
                with self.assertRaises(runtime.SetupError):
                    runtime.fetch(self.artifact, dest, None, Mock())
            self.assertFalse(dest.exists())
            self.assertFalse(dest.with_suffix(".whl.part").exists())

    @patch.object(runtime.time, "sleep")
    def test_retry_transient_download_only(self, sleep):
        dest = self.root / self.artifact.filename
        http = runtime.urllib.error.HTTPError
        errors = [TimeoutError(), http(self.artifact.url, 503, "", {}, None), self.response(b"test")]
        with patch.object(runtime.urllib.request, "urlopen", side_effect=errors) as download:
            runtime.fetch(self.artifact, dest, None, Mock())
        self.assertEqual((download.call_count, sleep.call_count), (3, 2))
        self.assertTrue(runtime.valid(dest, self.artifact))
        for error, attempts in ((http(self.artifact.url, 403, "", {}, None), 1), (TimeoutError(), 3)):
            with patch.object(runtime.urllib.request, "urlopen", side_effect=error) as download:
                with self.assertRaises(runtime.SetupError):
                    runtime.fetch(self.artifact, dest, None, Mock())
            self.assertEqual(download.call_count, attempts)
            self.assertTrue(runtime.valid(dest, self.artifact))

    def test_retry_after_interruption_and_offline_cache_hit(self):
        dest = self.root / self.artifact.filename
        dest.with_suffix(".whl.part").write_bytes(b"te")
        dest.write_bytes(b"junk")
        with patch.object(runtime.urllib.request, "urlopen", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                runtime.fetch(self.artifact, dest, None, Mock())
        self.assertEqual(dest.read_bytes(), b"junk")
        with patch.object(runtime.urllib.request, "urlopen", return_value=self.response(b"test")) as download:
            with redirect_stderr(io.StringIO()) as progress:
                runtime.prepare(self.root, [self.artifact])
                runtime.prepare(self.root, [self.artifact])
        self.assertEqual(download.call_count, 1)
        self.assertTrue(runtime.valid(dest, self.artifact))
        last = json.loads(progress.getvalue().splitlines()[-1].removeprefix("OPENSTUDIO_SETUP_PROGRESS "))
        self.assertEqual(last["bytesCached"], 4)
        self.assertEqual(last["bytesTotal"], 4)

    def test_external_redirect_is_rejected(self):
        source = self.response(b"test")
        source.geturl = lambda: "https://example.invalid/test.whl"
        with patch.object(runtime.urllib.request, "urlopen", return_value=source):
            with self.assertRaisesRegex(runtime.SetupError, "Unexpected"):
                runtime.fetch(self.artifact, self.root / self.artifact.filename, None, Mock())

    def test_offline_package_install_never_invokes_a_resolver_or_shell(self):
        with patch.object(runtime, "prepare") as prepare, patch.object(runtime, "report"), \
                patch.object(runtime.shutil, "disk_usage", return_value=Mock(free=2**34)), \
                patch.object(runtime.subprocess, "run", return_value=Mock(returncode=0)) as execute:
            for downloader in [True, False]:
                execute.reset_mock()
                runtime.install(self.root, downloader)
                artifacts = prepare.call_args.args[1]
                self.assertEqual(len(artifacts), 16 if downloader else 56)
                self.assertEqual(runtime.SOURCE in artifacts, not downloader)
                commands = [call.args[0] for call in execute.call_args_list]
                self.assertEqual(commands[-1][-1], "check")
                for cmd in commands[:-1]:
                    self.assertEqual(cmd[:5], [sys.executable, "-I", "-B", "-m", "pip"])
                    self.assertIn("--no-index", cmd)
                    self.assertIn("--no-deps", cmd)
                    self.assertIn("--no-build-isolation", cmd)
                    self.assertIn("--require-virtualenv", cmd)
                    self.assertNotIn("https://", " ".join(cmd))
                    self.assertEqual(Path(cmd[-1]).parent, self.root)

    def test_low_space_refuses_before_download(self):
        with patch.object(runtime.shutil, "disk_usage", return_value=Mock(free=1)), \
                patch.object(runtime, "prepare") as prepare:
            with self.assertRaisesRegex(runtime.SetupError, "Insufficient"):
                runtime.install(self.root, False)
            prepare.assert_not_called()

    def test_pip_errors_do_not_echo_private_configuration(self):
        with patch.object(runtime.subprocess, "run", return_value=Mock(returncode=1, stdout=b"HF_TOKEN=secret")):
            with self.assertRaises(runtime.SetupError) as caught:
                runtime.run_pip("Package check", "check")
            self.assertNotIn("secret", str(caught.exception))
        with patch.object(runtime.subprocess, "run", side_effect=subprocess.TimeoutExpired(["pip"], 10)):
            with self.assertRaisesRegex(runtime.SetupError, "timed out"):
                runtime.run_pip("Package check", "check")

    def test_source_revision_and_module_files_must_both_match(self):
        dist = Mock()
        dist.locate_file.return_value = self.root
        dist.read_text.return_value = '{"archive_info":{}}'
        with self.assertRaisesRegex(runtime.SetupError, "revision"):
            runtime.check_diffusers(dist)
        dist.read_text.return_value = json.dumps({"archive_info":{"hashes":{"sha256":runtime.SOURCE_DIGEST}}})
        module = self.root / "module.py"
        module.write_bytes(b"intact")
        row = "module.py " + hashlib.sha256(b"intact").hexdigest() + "\n"
        with patch.object(runtime, "MODULE_DIGEST", hashlib.sha256(row.encode()).hexdigest()):
            runtime.check_diffusers(dist)
            module.write_bytes(b"changed")
            with self.assertRaisesRegex(runtime.SetupError, "changed"):
                runtime.check_diffusers(dist)

    def test_probe_has_no_package_fetch_or_model_account_access(self):
        def inspect():
            self.assertNotIn("HF_TOKEN", os.environ)
            self.assertEqual(os.environ["HF_HUB_OFFLINE"], "1")
            self.assertEqual(os.environ["PIP_CONFIG_FILE"], os.devnull)
            self.assertNotIn("PIP_INDEX_URL", os.environ)
        with patch.dict(os.environ, {"HF_TOKEN":"secret", "PIP_INDEX_URL":"private"}), \
                patch.object(sys, "argv", ["helper", "probe"]), patch.object(runtime, "check_venv"), \
                patch.object(runtime, "check_platform"), patch.object(runtime, "install") as install, \
                patch.object(runtime, "probe", side_effect=inspect), patch.object(sys, "stdout", io.StringIO()) as out:
            runtime.main()
            install.assert_not_called()
            self.assertEqual(out.getvalue().strip(), "OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1")


if __name__ == "__main__":
    unittest.main()

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

from tools.verify_tone3000 import verify


class Tone3000ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.cache = self.root / "CMakeCache.txt"
        self.app = self.root / "OpenStudio"
        self.key = b"t3k_pub_" + b"a" * 32
        self.entry = b"OPENSTUDIO_TONE3000_CLIENT_ID_VALUE:STRING="
        self.cache.write_bytes(self.entry + self.key + b"\r\n")

    def test_native_payload_requires_exact_configured_id(self):
        for name in ("OpenStudio", "OpenStudio.exe"):
            app = self.root / name
            app.write_bytes(b"prefix\0" + self.key + b"\0suffix")
            verify(app, self.root)
            for wrong in (b"", self.key + b"x", self.key[:-1] + b"b"):
                app.write_bytes(b"prefix\0" + wrong + b"\0suffix")
                with self.assertRaisesRegex(ValueError, "missing the configured"):
                    verify(app, self.root)

    def test_missing_blank_ambiguous_and_nonpublic_configuration(self):
        self.app.write_bytes(self.key + b"\0")
        for invalid in (b"", b"  ", b"private", self.key + b" ", self.key + b"\n" + self.entry + self.key):
            self.cache.write_bytes(self.entry + invalid)
            with self.assertRaisesRegex(ValueError, "publishable"):
                verify(self.app, self.root)
        self.cache.write_bytes(b"unrelated:STRING=1\n")
        with self.assertRaises(ValueError):
            verify(self.app, self.root)

    def test_mac_requires_every_slice(self):
        def thin(args, check):
            Path(args[-1]).write_bytes(self.key + b"\0" if args[3] == "arm64" else b"unconfigured")

        with patch("tools.verify_tone3000.subprocess.check_output", return_value="arm64 x86_64"), \
             patch("tools.verify_tone3000.subprocess.run", side_effect=thin):
            with self.assertRaisesRegex(ValueError, "x86_64"):
                verify(self.root / "OpenStudio.app", self.root)

    def test_release_jobs_check_the_binary_before_archiving(self):
        path = Path(__file__).resolve().parents[1] / ".github/workflows/release.yml"
        jobs = yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"]
        for os, app in (("windows", "OpenStudio.exe"), ("macos", "OpenStudio.app"), ("linux", "OpenStudio")):
            steps = jobs["build-" + os]["steps"]
            runs = [step.get("run", "") for step in steps]
            configure = next(i for i, run in enumerate(runs) if "-DOPENSTUDIO_TONE3000_CLIENT_ID_VALUE=" in run)
            build = next(i for i, run in enumerate(runs) if "cmake --build" in run and "--target OpenStudio" in run)
            guard = next(i for i, run in enumerate(runs) if "tools/verify_tone3000.py" in run)
            archive = next(i for i, run in enumerate(runs) if "tools/build-symbols.py archive" in run)
            self.assertTrue(configure < build < guard < archive)
            self.assertIn('/Release/' + app + '"', runs[guard])
            self.assertNotIn("if", steps[guard])
            self.assertFalse(steps[guard].get("continue-on-error"))

    def test_verify_candidates_use_only_the_public_variable(self):
        path = Path(__file__).resolve().parents[1] / ".github/workflows/verify.yml"
        jobs = yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"]
        for os in ("windows", "macos", "linux"):
            steps = jobs["verify-" + os]["steps"]
            configure = next(step for step in steps if step.get("name") == "Configure CMake")
            self.assertEqual(configure["env"]["TONE3000_PUBLISHABLE_KEY"],
                             "${{ vars.TONE3000_PUBLISHABLE_KEY }}")
            self.assertIn("-DOPENSTUDIO_TONE3000_CLIENT_ID_VALUE=", configure["run"])
            guard = next(step for step in steps if "tools/verify_tone3000.py" in step.get("run", ""))
            self.assertEqual(guard["if"], "vars.TONE3000_PUBLISHABLE_KEY != ''")

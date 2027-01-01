"""Launcher diagnostics only. No Android SDK or device required."""
from pathlib import Path
import runpy
import tempfile
import unittest

launcher_failure = runpy.run_path(str(Path(__file__).with_name("check_dispatch.py")))["launcher_failure"]


class DispatchLogTest(unittest.TestCase):
    def test_launcher_formats_and_failure_priority(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "android.log"
            for line in ("FATAL | user data", "PANIC: missing", "ERROR | not enough space",
                         "emulator: ERROR: disk", "emulator: PANIC: invalid"):
                with self.subTest(line=line):
                    path.write_text(f"INFO | start\n{line}\nINFO | exiting\n")
                    self.assertEqual(launcher_failure(path, 1), f"Emulator exited (1): {line}")
            path.write_text("FATAL | reason\nemulator: ERROR: incidental\n")
            self.assertEqual(launcher_failure(path, 2), "Emulator exited (2): FATAL | reason")

    def test_missing_or_oversized_log_has_a_bounded_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "android.log"
            self.assertEqual(launcher_failure(path, -2), "Emulator exited (-2): No launcher output")
            path.write_bytes(b"FATAL | old\n" + b"x" * 20000 + b"\xff")
            diagnostic = launcher_failure(path, 5)
            self.assertLess(len(diagnostic), 550)
            self.assertNotIn("old", diagnostic)
            self.assertTrue(diagnostic.endswith("\ufffd"))


if __name__ == "__main__":
    unittest.main()

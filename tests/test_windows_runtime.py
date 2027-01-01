"""Offline Windows runtime boundaries. No GPU, room, signing or Store account needed."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class WindowsRuntimeTests(unittest.TestCase):
    def test_application_paths_do_not_start_a_shell(self):
        for relative in ("Source/StemSeparator.cpp", "Source/CollaborationPrototype.cpp",
                         "Source/WindowsGpuProbe.h", "Source/WindowsCollaborationIdentity.h",
                         "tools/install_ai_tools.py", "tools/collaboration_server.py",
                         "tools/collaboration_private.py"):
            with self.subTest(file=relative):
                source = (ROOT / relative).read_text(encoding="utf-8")
                self.assertNotRegex(source, r"(?i)powershell|\bpwsh\b|Get-CimInstance|\btaskkill\b")
                self.assertNotRegex(source, r"shell\s*=\s*True|\bos\.system\(")

    def test_runtime_packaging_retires_legacy_helper(self):
        self.assertFalse((ROOT / "tools/collaboration-certificate.ps1").exists())
        cmake = (ROOT / "CMakeLists.txt").read_text(encoding="utf-8")
        assets = re.search(r"foreach\(COLLABORATION_FILE ([^)]+)\)", cmake).group(1).split()
        self.assertCountEqual(assets, ["collaboration_private.py", "collaboration_server.py",
                                      "collaboration_client.py"])
        self.assertNotIn("openstudio_windows_runtime_checks", "\n".join(
            line for line in cmake.splitlines() if "openstudio_copy" in line))

    def test_real_adapter_selection_without_shell_on_path(self):
        with tempfile.TemporaryDirectory() as directory:
            if os.name == "nt":
                helper = Path(os.environ["OPENSTUDIO_WINDOWS_RUNTIME_CHECKS"])
            else:
                helper = Path(directory) / "gpu-tests"
                subprocess.run(["c++", "-std=c++20", "-I", ROOT / "Source",
                                ROOT / "tests/WindowsRuntimeChecks.cpp", "-o", helper], check=True)
            self.assertTrue(helper.is_absolute())
            subprocess.run([helper], env={**os.environ, "PATH": ""}, timeout=30,
                           cwd=directory, check=True)

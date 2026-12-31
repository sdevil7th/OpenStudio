"""Standalone test of the shared instrument kernel. No JUCE or device required."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class StudioPerformanceTest(unittest.TestCase):
    def test_voice_bank(self):
        source = Path(__file__).resolve().with_name("studio_performance.cpp")
        compiler = os.environ.get("CXX", "cl" if os.name == "nt" else "c++")
        with tempfile.TemporaryDirectory(prefix="studio-performance-") as folder:
            binary = Path(folder) / ("voices.exe" if os.name == "nt" else "voices")
            if Path(compiler).stem.lower() in ("cl", "clang-cl"):
                flags = ["/std:c++17", "/EHsc", "/O2", "/Fe:" + str(binary)]
            else:
                flags = ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-O2", "-o", binary]
            subprocess.run([compiler, *flags, source], cwd=folder, check=True, timeout=90)
            subprocess.run([binary], cwd=folder, check=True, timeout=30)


if __name__ == "__main__":
    unittest.main()

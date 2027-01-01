"""Standalone test of the shared instrument kernel. No JUCE or device required."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class StudioPerformanceTest(unittest.TestCase):
    def test_voice_bank(self):
        self.run_probe("studio_performance.cpp")

    def test_stereo_placement_and_mono_fold(self):
        self.run_probe("studio_stereo.cpp")

    def test_control_smoothing_settles(self):
        self.run_probe("studio_denormals.cpp")

    def test_open_strings_resonate(self):
        self.run_probe("studio_sympathetic.cpp")

    def test_synth_connected_notes(self):
        self.run_probe("studio_synth.cpp")

    def test_ambient_release(self):
        self.run_probe("studio_atmosphere.cpp")

    def test_bows_and_winds(self):
        self.run_probe("studio_winds.cpp")

    def test_grand_damper_contact(self):
        self.run_probe("studio_damper.cpp")

    def test_classic_piano_touch(self):
        self.run_probe("classic_piano.cpp")

    def test_grand_excitation_and_decay(self):
        self.run_probe("studio_grand.cpp")

    def test_fretted_articulations(self):
        self.run_probe("studio_frets.cpp")

    def test_string_excitation(self):
        self.run_probe("studio_excitation.cpp")

    def test_string_loop_loss(self):
        self.run_probe("studio_string_loss.cpp")

    def test_drum_articulations(self):
        self.run_probe("studio_drums.cpp")

    def test_desktop_midi_routing(self):
        self.run_probe("studio_midi_routing.cpp")

    def run_probe(self, name):
        source = Path(__file__).resolve().with_name(name)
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

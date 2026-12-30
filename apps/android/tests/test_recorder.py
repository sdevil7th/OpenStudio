"""Host-side smoke test. No Android SDK, microphone, service or user media."""
import os
import re
import signal
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
import wave
from xml.etree import ElementTree


class RecorderTest(unittest.TestCase):
    def test_queue_and_recovery(self):
        tests = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(prefix="studio-recorder-") as temp:
            folder = Path(temp)
            exe = folder / "test"
            subprocess.run([
                os.environ.get("CXX", "c++"), "-std=c++17", "-Wall", "-Wextra",
                "-Werror", "-pthread", "-I", tests.parent / "app/src/main/cpp",
                tests / "RecorderTest.cpp", "-o", exe,
            ], cwd=folder, check=True)
            subprocess.run([exe], cwd=folder, timeout=15, check=True)
            with wave.open(str(folder / "recover.wav")) as take:
                self.assertEqual(take.getparams()[:4], (1, 2, 44100, 5))
                self.assertEqual(take.readframes(10), struct.pack("<5h", -32768, 32767, 0, -1, 1))
            self.assertFalse((folder / "recover.wav.part").exists())
            with wave.open(str(folder / "regular.wav")) as take:
                self.assertEqual(take.getparams()[:4], (1, 2, 48000, 51200))
            self.assertFalse((folder / "no-header.wav.part").exists())
            self.assertFalse((folder / "no-header.wav").exists())
            with wave.open(str(folder / "short.wav")) as take:
                self.assertEqual(take.getparams()[:4], (2, 2, 48000, 2))
                self.assertEqual(take.readframes(3), struct.pack("<4h", 7, -7, 11, -11))
            self.assertEqual((folder / "short.wav").stat().st_size, 52)
            self.assertEqual((folder / "existing.wav").read_bytes(), b"preserve")
            self.assertTrue((folder / "existing.wav.part").exists())
            for name in ("empty", "damaged"):
                self.assertFalse((folder / f"{name}.wav").exists())
                self.assertTrue((folder / f"{name}.wav.part").exists())


    def test_take_process_death_and_disk_errors(self):
        tests = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(prefix="studio-fault-") as temp:
            folder = Path(temp)
            exe = folder / "fault"
            subprocess.run([os.environ.get("CXX", "c++"), "-std=c++17", "-Wall", "-Wextra",
                            "-Werror", "-I", tests.parent / "app/src/main/cpp",
                            tests / "TakeFaultProcess.cpp", "-o", exe], cwd=folder, check=True)

            def run(mode):
                step = subprocess.run([exe, mode], cwd=case, timeout=10)
                self.assertEqual(step.returncode, -signal.SIGKILL if mode.startswith("kill-") else 0, mode)

            def verify(expected):
                with wave.open(str(wav)) as take:
                    self.assertEqual(take.getparams()[:4], (2, 2, 8000, len(expected) // 4))
                    self.assertEqual(take.readframes(take.getnframes()), expected)
                before = wav.read_bytes()
                run("refuse")
                self.assertEqual(wav.read_bytes(), before)

            pcm = b"".join(struct.pack("<hh", i, -i) for i in range(1, 8193))
            for name in ("kill-capture", "kill-short-write", "kill-sync-error", "kill-after-link",
                         "collision", "alias", "shortened", "replaced", "empty-replaced"):
                case = folder / name
                case.mkdir()
                wav = case / "take-test.wav"
                part = case / "take-test.wav.part"
                with self.subTest(fault=name):
                    if name in ("shortened", "replaced", "empty-replaced"):
                        run(name)
                        self.assertFalse(wav.exists())
                        self.assertTrue(part.is_file())
                        if name == "shortened":
                            self.assertEqual(part.read_bytes()[44:], pcm[:8000 * 4])
                        else:
                            self.assertEqual(part.read_bytes(), (case / "untouched").read_bytes())
                        continue
                    if name in ("kill-capture", "kill-short-write", "kill-sync-error"):
                        run(name)
                        self.assertFalse(wav.exists())
                        extra = {"kill-capture": b"", "kill-short-write": pcm[:11], "kill-sync-error": pcm}[name]
                        self.assertEqual(part.read_bytes()[44:], pcm + extra)
                        expected = pcm + extra[:len(extra) // 4 * 4]
                        for failure in ("full-header", "full-sync", "full-publish", "kill-before-link"):
                            run(failure)
                            self.assertFalse(wav.exists())
                            self.assertEqual(part.read_bytes()[44:], expected)
                        run("recover")
                        self.assertFalse(part.exists())
                        verify(expected)
                        continue
                    run("kill-capture")
                    if name == "alias":
                        other = case / "another-take.wav"
                        os.link(part, other)
                        before = other.read_bytes()
                        run("refuse")
                        self.assertFalse(wav.exists())
                        self.assertEqual(other.read_bytes(), before)
                    elif name == "collision":
                        run(name)
                        run("refuse")
                        self.assertEqual(wav.read_bytes(), b"earlier recording")
                        self.assertEqual(part.read_bytes()[44:], pcm)
                    else:
                        run(name)
                        self.assertTrue(part.samefile(wav))
                        verify(pcm)

    def test_monitor_and_long_capture(self):
        tests = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(prefix="studio-engine-") as temp:
            folder = Path(temp)
            exe = folder / "test"
            subprocess.run([
                os.environ.get("CXX", "c++"), "-std=c++17", "-Wall", "-Wextra",
                "-O2", "-Werror", "-pthread", "-I", tests.parent / "app/src/main/cpp",
                tests / "EngineTest.cpp", "-o", exe,
            ], cwd=folder, check=True)
            subprocess.run([exe], cwd=folder, timeout=120, check=True)
            with wave.open(str(folder / "long.wav")) as take:
                self.assertEqual(take.getparams()[:4], (1, 2, 48000, 43_200_000))
                for second in range(900):
                    samples = bytearray(2 * 48000)
                    struct.pack_into("<h", samples, 0, second + 1)
                    if second == 899:
                        struct.pack_into("<h", samples, -2, -32768)
                    self.assertTrue(take.readframes(48000) == samples, f"PCM mismatch at {second}s")
                self.assertEqual(take.readframes(1), b"")
            self.assertFalse((folder / "long.wav.part").exists())
            for choice, channels, pcm in [
                    (1, 1, (-32768, 0, 45)), (2, 1, (3000, -7, 32767)),
                    (3, 2, (-32768, 3000, 0, -7, 45, 32767))]:
                with wave.open(str(folder / f"{choice}.wav")) as take:
                    self.assertEqual(take.getparams()[:4], (channels, 2, 48000, 3))
                    self.assertEqual(take.readframes(4), struct.pack(f"<{len(pcm)}h", *pcm))
            self.assertTrue((folder / "damaged.wav.part").exists())
            self.assertFalse((folder / "damaged.wav").exists())
            self.assertEqual((folder / "pair.wav").stat().st_size, 44 + 4 * 43_200_000)
            with wave.open(str(folder / "pair.wav")) as take:
                self.assertEqual(take.getparams()[:4], (2, 2, 48000, 43_200_000))
                for second in range(900):
                    samples = bytearray(4 * 48000)
                    struct.pack_into("<h", samples, 0, second + 1)
                    struct.pack_into("<h", samples, -2, -(second + 1))
                    self.assertTrue(take.readframes(48000) == samples, f"Stereo mismatch at {second}s")
                self.assertEqual(take.readframes(1), b"")
            self.assertFalse((folder / "pair.wav.part").exists())

    def test_folder_copy(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory(prefix="studio-folder-") as temp:
            subprocess.run(["javac", "-d", temp, source / "TransferPolicy.java",
                            source / "FolderCopy.java", tests / "FolderCopyTest.java"],
                           cwd=temp, check=True)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.FolderCopyTest"],
                           cwd=temp, check=True)

    def test_quick_owner(self):
        tests = Path(__file__).resolve().parent
        model = tests.parent / "app/src/main/java/org/openstudio/recorder/QuickOwner.java"
        with tempfile.TemporaryDirectory(prefix="studio-quick-owner-") as temp:
            subprocess.run(["javac", "-d", temp, model, tests / "QuickOwnerTest.java"], cwd=temp, check=True)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.QuickOwnerTest"],
                           cwd=temp, timeout=20, check=True)

    def test_quick_verifier(self):
        import runpy
        verify = runpy.run_path(str(Path(__file__).with_name("verify_apk.py")))["verify_quick_service"]
        manifest = """service (line=52)
            A: android:exported(0x01010010)=(type 0x12)0x0
            A: android:stopWithTask(0x0101036a)=(type 0x12)0xffffffff
            A: android:foregroundServiceType(0x01010599)=(type 0x11)0x80"""
        verify(manifest)
        for invalid in [manifest.replace("0x80", "0x82"), manifest.replace("0x0\n", "0xffffffff\n"),
                        manifest.replace("0xffffffff", "0x0"), manifest + " android:process(0x1)=external",
                        manifest.replace("android:exported", "android:missing")]:
            with self.assertRaises(ValueError):
                verify(invalid)

    def test_quick_receipt_resources(self):
        source = Path(__file__).resolve().parent.parent / "app/src/main/res"
        strings = ElementTree.parse(source / "values/strings.xml")
        for name, formats, unit in (("journal", ["1$s", "2$d"], "block"),
                                    ("receipt", ["1$s", "2$d"], "block"),
                                    ("take_summary", ["1$d", "2$s", "3$d"], "frame")):
            message = strings.find(f"./plurals[@name='{name}']")
            self.assertIsNotNone(message)
            for quantity, noun in (("one", unit), ("other", unit + "s")):
                text = message.findtext(f"item[@quantity='{quantity}']")
                self.assertEqual(sorted(re.findall(r"%(\d+\$[ds])", text)), formats)
                self.assertIn(noun, text.split())
        # A delayed capacity estimate must remain separated from the current
        # foreground or background instruction on compact screens.
        self.assertEqual(strings.findtext("./string[@name='recorder_details']"), r"%1$s\n%2$s")

    def test_capture_rules(self):
        tests = Path(__file__).resolve().parent
        policy = tests.parent / "app/src/main/java/org/openstudio/recorder/CaptureRules.java"
        with tempfile.TemporaryDirectory(prefix="studio-capture-") as temp:
            subprocess.run(["javac", "-d", temp, policy, policy.with_name("TakeReceipt.java"),
                            tests / "CaptureRulesTest.java"],
                           cwd=temp, check=True)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.CaptureRulesTest"],
                           cwd=temp, check=True)

    def test_cloud_policy(self):
        tests = Path(__file__).resolve().parent
        policy = tests.parent / "app/src/main/java/org/openstudio/recorder/CloudPolicy.java"
        with tempfile.TemporaryDirectory(prefix="studio-cloud-") as temp:
            subprocess.run(["javac", "-d", temp, policy, tests / "CloudPolicyTest.java"],
                           cwd=temp, check=True)
            headers = (tests.parents[2] / "frontend/web/static/_headers").read_text()
            destinations = re.search(r"connect-src [^;]*;", headers)
            self.assertIsNotNone(destinations)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.CloudPolicyTest",
                            destinations.group()], cwd=temp, check=True)

    def test_editor_back(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory(prefix="studio-back-") as temp:
            subprocess.run(["javac", "-d", temp, source / "EditorBack.java",
                            tests / "EditorBackTest.java"], cwd=temp, check=True)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.EditorBackTest"],
                           cwd=temp, check=True)

    def test_transfer_policy(self):
        tests = Path(__file__).resolve().parent
        policy = tests.parent / "app/src/main/java/org/openstudio/recorder/TransferPolicy.java"
        with tempfile.TemporaryDirectory(prefix="studio-bridge-") as temp:
            subprocess.run(["javac", "-d", temp, policy, policy.with_name("ExportSink.java"),
                            tests / "TransferPolicyTest.java"],
                           cwd=temp, check=True)
            subprocess.run(["java", "-cp", temp, "org.openstudio.recorder.TransferPolicyTest"],
                           cwd=temp, check=True)


if __name__ == "__main__":
    unittest.main()

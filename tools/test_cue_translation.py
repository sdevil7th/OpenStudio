"""Offline checks for the optional multilingual tokenizer."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location("cue_translation", Path(__file__).with_name("cue_translation.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class TokenizerTests(unittest.TestCase):
    def test_supported_cpu_interpreters_select_an_exact_wheel(self):
        hashes = set()
        for system, architecture, minors, tag, suffix in (
                ("win32", "AMD64", (13,), "win_amd64", ".pyd"),
                ("darwin", "arm64", (11, 12, 13), "macosx_11_0_arm64", "-darwin.so"),
                ("linux", "x86_64", (11, 12, 13), "manylinux_2_28_x86_64", "-x86_64-linux-gnu.so")):
            for minor in minors:
                with self.subTest(system=system, minor=minor), \
                        patch.object(worker.sys, "platform", system), \
                        patch.object(worker.sys, "version_info", (3, minor)), \
                        patch.object(worker.platform, "machine", return_value=architecture):
                    asset, extension = worker.tokenizer_wheel()
                    self.assertTrue(asset[1].startswith("https://files.pythonhosted.org/packages/"))
                    self.assertIn(f"cp3{minor}-cp3{minor}-", asset[2])
                    self.assertTrue(asset[2].endswith(tag + ".whl"))
                    self.assertTrue(extension.endswith(suffix))
                    self.assertGreater(asset[3], 0)
                    self.assertRegex(asset[4], r"^[0-9a-f]{64}$")
                    hashes.add(asset[4])
        self.assertEqual(len(hashes), 7)

    def test_unknown_abi_is_rejected_before_any_download(self):
        with patch.object(worker.sys, "version_info", (3, 14)), \
                patch.object(worker.urllib.request, "urlopen") as download, tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ValueError, "compatible"):
                worker.prepare(Path(folder).resolve(), True, "m2m100")
            download.assert_not_called()

    def test_local_extraction_is_bounded_and_verifies_every_file_on_reuse(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            wheel = root / "fixture.whl"
            extension = "_sentencepiece.fixture.so"
            with zipfile.ZipFile(wheel, "w") as output:
                for name in ("__init__.py", "_version.py", extension, "../ignore-me"):
                    output.writestr("sentencepiece/" + name, name)
            asset = ("pypi", "", wheel.name, wheel.stat().st_size, hashlib.sha256(wheel.read_bytes()).hexdigest())
            with patch.object(worker, "tokenizer_wheel", return_value=(asset, extension)):
                worker.install_sentencepiece(root, True)
                worker.install_sentencepiece(root, False)
                self.assertFalse((root / "lib" / "ignore-me").exists())
                (root / "lib" / "sentencepiece" / extension).write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "Repair"):
                    worker.install_sentencepiece(root, False)


if __name__ == "__main__":
    unittest.main()

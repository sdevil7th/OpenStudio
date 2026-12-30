"""Verify pinned streaming patch application, idempotence and fail-closed behavior."""
import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
RELATIVE = Path("modules/juce_audio_formats/format/juce_BufferingAudioFormatReader.cpp")


class StreamingPatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = subprocess.check_output(
            ["git", "-C", str(ROOT / "build/_deps/juce-src"), "show", f"HEAD:{RELATIVE.as_posix()}"],
        ).decode("utf-8")
        cls.original_header = subprocess.check_output(
            ["git", "-C", str(ROOT / "build/_deps/juce-src"), "show", f"HEAD:{RELATIVE.with_suffix('.h').as_posix()}"],
        ).decode("utf-8")

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="openstudio-stream-patch-")
        self.root = Path(self.directory.name).resolve()
        self.assertTrue(self.root.is_relative_to(Path(tempfile.gettempdir()).resolve()))
        self.addCleanup(self.directory.cleanup)
        self.source = self.root / RELATIVE
        self.source.parent.mkdir(parents=True)
        self.header = self.source.with_suffix('.h')
        self.header.write_text(self.original_header, encoding="utf-8")

    def patch(self):
        return subprocess.run(
            ["cmake", f"-DJUCE_SOURCE_DIR={self.root}", "-P", str(ROOT / "cmake/ApplyJUCEStreamingPatches.cmake")],
            capture_output=True, text=True, check=False,
        )

    def test_pristine_then_repeat_preserves_exact_bytes(self):
        self.source.write_text(self.original, encoding="utf-8")
        self.assertEqual(self.patch().returncode, 0)
        first = self.source.read_bytes()
        header = self.header.read_bytes()
        self.assertNotEqual(hashlib.sha256(first).digest(), hashlib.sha256(self.original.encode()).digest())
        self.assertEqual(self.patch().returncode, 0)
        self.assertEqual(first, self.source.read_bytes())
        self.assertEqual(header, self.header.read_bytes())

    def test_unknown_header_fails_without_patching_source(self):
        self.source.write_text(self.original, encoding="utf-8")
        self.header.write_text(self.original_header.replace("void setReadTimeout", "void incompatibleTimeout"), encoding="utf-8")
        before = self.source.read_bytes()
        self.assertNotEqual(self.patch().returncode, 0)
        self.assertEqual(before, self.source.read_bytes())

    def test_unknown_context_fails_without_partial_write(self):
        self.source.write_text(self.original.replace("if (newBlocks.size() == numBlocks)", "if (newBlocks.size() == -1)"), encoding="utf-8")
        before = self.source.read_bytes()
        self.assertNotEqual(self.patch().returncode, 0)
        self.assertEqual(before, self.source.read_bytes())

    def test_missing_source_fails(self):
        self.assertNotEqual(self.patch().returncode, 0)

    def test_unknown_scheduler_fails_without_partial_write(self):
        self.source.write_text(self.original.replace("return readNextBufferChunk() ? 1 : 100;", "return 200;"), encoding="utf-8")
        before = self.source.read_bytes()
        header = self.header.read_bytes()
        self.assertNotEqual(self.patch().returncode, 0)
        self.assertEqual(before, self.source.read_bytes())
        self.assertEqual(header, self.header.read_bytes())


if __name__ == "__main__":
    unittest.main()

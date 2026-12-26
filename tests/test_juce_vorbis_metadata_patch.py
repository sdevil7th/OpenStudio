"""Check the dependency patch before the native Unicode round-trip tests."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "cmake/ApplyJUCEVorbisMetadataPatch.cmake"
ORIGINAL = """        if (auto* value = vorbis_comment_query (comment, name, 0))
            metadataValues.set (metadataName, value);"""


@unittest.skipUnless(shutil.which("cmake"), "CMake is required for dependency patch tests")
class VorbisMetadataPatchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "modules/juce_audio_formats/codecs/juce_OggVorbisAudioFormat.cpp"
        self.source.parent.mkdir(parents=True)

    def patch(self):
        return subprocess.run(["cmake", f"-DJUCE_SOURCE_DIR={self.root}", "-P", str(SCRIPT)],
                              capture_output=True, text=True, check=False)

    def test_utf8_conversion_and_repeat(self):
        self.source.write_bytes(ORIGINAL.replace("\n", "\r\n").encode())
        result = self.patch()
        self.assertEqual(result.returncode, 0, result.stderr)
        data = self.source.read_bytes()
        self.assertIn(b"CharPointer_UTF8::isValidString", data)
        self.assertIn(b"String::fromUTF8 (value)", data)
        self.assertEqual(self.patch().returncode, 0)
        self.assertEqual(self.source.read_bytes(), data)

    def test_reject_missing_changed_repeated_and_mixed_without_writing(self):
        self.assertNotEqual(self.patch().returncode, 0)
        self.source.write_text(ORIGINAL)
        self.assertEqual(self.patch().returncode, 0)
        patched = self.source.read_text()
        for text in (ORIGINAL.replace("name", "key"), ORIGINAL * 2, patched * 2, patched + ORIGINAL):
            with self.subTest(text=text):
                self.source.write_text(text)
                before = self.source.read_bytes()
                self.assertNotEqual(self.patch().returncode, 0)
                self.assertEqual(self.source.read_bytes(), before)

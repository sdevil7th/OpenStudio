import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


script = Path(__file__).resolve().parents[1] / "tools/verify-render-metadata.py"
spec = importlib.util.spec_from_file_location("render_metadata", script)
metadata = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metadata)


class RenderMetadataVerificationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.manifest = Path(directory.name) / "metadata-manifest.json"
        self.tags = {"title": "Some song"}
        self.entry = {"id": "ui-wav", "format": "wav", "expected": self.tags,
                      "tagged": str(self.manifest.with_name("tagged.wav")),
                      "plain": str(self.manifest.with_name("plain.wav"))}
        for key in ("plain", "tagged"):
            Path(self.entry[key]).write_bytes(key.encode())

    def verify(self, files, native=False):
        self.manifest.write_text(json.dumps({"files": files}), encoding="utf-8")
        return metadata.verify(self.manifest, Path("ffmpeg"), require_native_fixtures=native)

    def test_empty_duplicate_and_incomplete_native_manifests_fail(self):
        for files in ([], [self.entry, self.entry]):
            with self.subTest(files=files), self.assertRaisesRegex(ValueError, "distinct"):
                self.verify(files)
        with self.assertRaisesRegex(ValueError, "native"):
            self.verify([dict(self.entry, id="wav-native")], native=True)

    def test_invalid_and_empty_pcm_hashes_fail(self):
        for output in (b"", b"SHA256=", b"SHA256=garbage", b"SHA256=" + hashlib.sha256(b"").hexdigest().encode()):
            with self.subTest(output=output), patch.object(metadata.subprocess, "run") as run:
                run.return_value.stdout = output
                run.return_value.stderr = b""
                with self.assertRaisesRegex(ValueError, "digest"):
                    metadata.decoded_hash(Path("file.wav"), Path("ffmpeg"))

    def test_aliases_across_native_fixtures_and_controls_fail(self):
        files = []
        for name, fmt in metadata.NATIVE_FIXTURES.items():
            entry = dict(self.entry, id=name, format=fmt)
            for role in ("tagged", "plain"):
                path = self.manifest.with_name(f"{name}-{role}.{fmt}")
                path.write_bytes(role.encode())
                entry[role] = str(path)
            files.append(entry)
        native, src = files[:2]
        for role in ("tagged", "plain"):
            with self.subTest(role=role), self.assertRaisesRegex(ValueError, "reuses"):
                self.verify([native, dict(src, **{role: native[role]}), *files[2:]], native=True)
        alias = self.manifest.with_name("alias.wav")
        os.link(native["plain"], alias)
        with self.assertRaisesRegex(ValueError, "reuses"):
            self.verify([native, dict(src, tagged=str(alias)), *files[2:]], native=True)
        with self.assertRaisesRegex(ValueError, "reuses"):
            self.verify([dict(self.entry, plain=self.entry["tagged"])])

    def test_ffmpeg_errors_invalidate_an_otherwise_valid_digest(self):
        digest = hashlib.sha256(b"pcm").hexdigest()
        with patch.object(metadata.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = f"SHA256={digest}\n".encode()
            run.return_value.stderr = b"Error while decoding stream\n"
            with self.assertRaisesRegex(ValueError, "FFmpeg reported errors"):
                metadata.decoded_hash(Path("file.wav"), Path("ffmpeg"))
            run.return_value.stderr = b""
            self.assertEqual(metadata.decoded_hash(Path("file.wav"), Path("ffmpeg")), digest)

    def test_tag_control_and_decoded_audio_mismatches_fail(self):
        for tags, hashes, message in (([{}, {}], ["a", "a"], "expected"),
                                      ([self.tags, self.tags], ["a", "a"], "control"),
                                      ([self.tags, {}], ["a", "b"], "decoded audio")):
            with self.subTest(message=message), patch.object(metadata, "riff_tags", side_effect=tags), \
                    patch.object(metadata, "decoded_hash", side_effect=hashes), self.assertRaisesRegex(ValueError, message):
                self.verify([self.entry])

    def test_ui_fixture_subset_is_supported(self):
        with patch.object(metadata, "riff_tags", side_effect=[self.tags, {}]), \
                patch.object(metadata, "decoded_hash", return_value="equal"):
            self.assertTrue(self.verify([self.entry])["pass"])

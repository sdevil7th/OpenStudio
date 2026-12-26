import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("reference_asr", Path(__file__).with_name("reference_asr.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class ReferenceASRTests(unittest.TestCase):
    def test_draft_normalization_never_silently_truncates(self):
        self.assertEqual(worker.draft_text(" First\r\nsecond. "), "First\nsecond.")
        for value in ("", "a"*1001, "\0hello", "\U0001f600"*501, None):
            with self.assertRaises(worker.ProtocolError):
                worker.draft_text(value)

    def test_exact_owned_audio_and_transcript_identity(self):
        raw = b"private fixture bytes"
        expected = dict(id="a"*32, sha256=hashlib.sha256(raw).hexdigest(), label="QA", rights="permission", scope="QA", evidence="QA", createdAt=1, start=2, duration=4, sampleRate=16000)
        ref = dict(expected, version=1, audio=base64.b64encode(raw).decode())
        self.assertEqual(worker.reference_audio(ref, expected), raw)
        for key in expected:
            with self.assertRaises(worker.ProtocolError):
                worker.reference_audio(ref, dict(expected, **{key: "changed"}))
        with self.assertRaises(worker.ProtocolError):
            worker.reference_audio(ref, dict(expected, transcript={"revision": 2}))
        with self.assertRaises(worker.ProtocolError):
            worker.reference_audio(dict(ref, audio=base64.b64encode(b"changed").decode()), expected)

    def test_model_manifest_uses_fixed_safe_tensor_files(self):
        manifest = worker.manifest()
        self.assertEqual(manifest["language"], "en")
        self.assertEqual(sum(f["size"] for f in manifest["files"]), manifest["downloadBytes"])
        for file in manifest["files"]:
            self.assertTrue(file["url"].startswith("https://huggingface.co/openai/whisper-tiny.en/resolve/"+manifest["revision"]+"/"))
            self.assertNotIn("/", file["path"])
            self.assertEqual(len(file["sha256"]), 64)
            self.assertFalse(file["path"].endswith((".py", ".bin")))

    def test_optional_multilingual_model_is_separate_and_checksum_pinned(self):
        manifest=worker.manifest(True)
        self.assertEqual(manifest["languages"],["es","de"])
        self.assertEqual(manifest["license"],"Apache-2.0")
        self.assertNotEqual(manifest["revision"],worker.manifest()["revision"])
        self.assertEqual(sum(f["size"] for f in manifest["files"]),155454211)
        self.assertNotEqual(worker.model_path(Path("."),True),worker.model_path(Path(".")))
        for f in manifest["files"]:
            self.assertEqual(f["url"],"https://huggingface.co/openai/whisper-tiny/resolve/"+manifest["revision"]+"/"+f["path"])
            self.assertRegex(f["sha256"],r"^[a-f0-9]{64}$")

    @unittest.skipUnless(os.name == "nt", "DPAPI requires Windows")
    def test_private_draft_roundtrip_is_ciphertext(self):
        data = {"version": 1, "transcriptText": "Private reference words"}
        encrypted = base64.b64decode(worker.protect(data))
        self.assertNotIn(b"Private reference words", encrypted)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "draft.voice"
            path.write_bytes(encrypted)
            self.assertEqual(worker.common.unprotect(path), data)


if __name__ == "__main__":
    unittest.main()

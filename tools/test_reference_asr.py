import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("reference_asr", Path(__file__).with_name("reference_asr.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class ReferenceASRTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "posix", "Native POSIX socket channel")
    def test_private_draft_uses_stdin_socket_and_returns_only_a_byte_count(self):
        private = {"reference": {"id": "a" * 32}, "record": {"audio": "private audio"}}
        payload = json.dumps(private).encode("utf-8")
        words = "Wait, you’re here!"
        native, worker_end = socket.socketpair()
        with native, worker_end, worker_end.makefile("rb") as stream, \
                patch.object(worker, "transcribe", return_value=words) as transcribe, \
                patch.object(worker.common, "unprotect") as decrypt:
            native.settimeout(1)
            native.sendall(str(len(payload)).encode("ascii") + b"\n" + payload)
            native.shutdown(socket.SHUT_WR)
            report = worker.transcribe_private(None, stream)
            self.assertEqual(report, {"success": True, "draftBytes": len(words.encode())})
            self.assertEqual(native.recv(4001), words.encode())
            transcribe.assert_called_once_with(None, private, None, private_record=private["record"])
            decrypt.assert_not_called()

    def test_private_request_requires_a_record_before_transcription(self):
        import io
        for data in (b"2\n{}", b"9\n{}", b"8388609\n"):
            with self.subTest(data=data), patch.object(worker, "transcribe") as transcribe, \
                    self.assertRaises(worker.ProtocolError):
                worker.transcribe_private(None, io.BytesIO(data))
            transcribe.assert_not_called()

    def test_runtime_follows_shared_platform_lock(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            runtime = root / "selected-lock.txt"
            runtime.write_bytes(b"QA")
            marker = worker.common.manifest()
            marker["requirementsSha256"] = worker.common.digest(runtime)
            worker.common.write_json(root / "ready.json", marker)
            with patch.object(worker.common, "runtime_requirements", return_value=runtime):
                worker.check_runtime(root)
                runtime.write_bytes(b"different lock")
                with self.assertRaises(worker.ProtocolError):
                    worker.check_runtime(root)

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

"""Protocol tests; real model/file/UI evidence is recorded separately."""
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("voice_clone", Path(__file__).with_name("voice_clone.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class PermissionTests(unittest.TestCase):
    def test_request_evidence_digest_revalidates_private_record(self):
        proof = "Voiceover approval · বাংলা"
        vault = {"id": "fixture", "evidence": proof}
        request = {**vault, "evidence": "sha256:" + hashlib.sha256(proof.encode()).hexdigest()}
        worker.verify_reference_fields(vault, request)
        worker.verify_reference_fields(vault, vault)
        for changed in ("", None, proof + " revoked"):
            with self.assertRaises(worker.ProtocolError):
                worker.verify_reference_fields({**vault, "evidence": changed}, request)


class Sequence:
    def __init__(self, values):
        self.values = values
        self.shape = (1, len(values))
    def __getitem__(self, key):
        return self.values[key[1]]


class VoiceCloneProtocol(unittest.TestCase):
    def test_provider_errors_never_publish_private_transcript_text(self):
        self.assertNotIn("private words", worker.worker_error(ValueError("private words")))
        self.assertEqual(worker.worker_error(worker.ProtocolError("Fixed safe error")), "Fixed safe error")
    def test_explicit_languages_match_the_pinned_manifest_and_runtime(self):
        self.assertEqual(list(worker.LANGUAGES), worker.manifest()["outputLanguages"])
        for name in worker.LANGUAGES:
            self.assertEqual(worker.requested_language({"language": name}, [name.lower()]), name)
            with self.assertRaises(worker.ProtocolError): worker.requested_language({"language": name}, [])
        for name in [None, "", "Auto", "Hindi", "en", "english", ["English"]]:
            with self.assertRaises(worker.ProtocolError): worker.requested_language({"language": name})

    def test_pronunciation_is_verified_single_pass_and_cannot_smuggle_instructions(self):
        script = {"version": 1, "emphasis": "none", "pauseMs": 0, "substitutions": [{"from": "OpenStudio", "to": "Open Stage"}, {"from": "Stage", "to": "Space"}], "spokenText": "Open Stage Stage"}
        self.assertEqual(worker.spoken_text({"text": "OpenStudio Stage", "script": {**script, "spokenText": "Open Stage Space"}}), "Open Stage Space")
        for patch in [{"spokenText": "tampered"}, {"emphasis": "strong"}, {"phoneme":{"word":"lead","ipa":"led"}}, {"wordCues":[{"word":"lead","occurrence":1,"pauseAfterMs":200}]}, {"pauseMs": True}, {"substitutions": [{"from": "OpenStudio", "to": "<break/>"}]}, {"substitutions": [{"from": "OpenStudio", "to": ""}]}]:
            with self.assertRaises(worker.ProtocolError): worker.spoken_text({"text": "OpenStudio Stage", "script": {**script, **patch}})

    def test_legacy_and_cleared_references_keep_speaker_only_mode(self):
        expected = ({"x_vector_only_mode": True}, "qwen-default-seed42-max250-v1")
        self.assertEqual(worker.reference_prompt({"version": 1}, {}), expected)
        metadata = {"version": 1, "revision": 2, "language": "en", "sha256": ""}
        self.assertEqual(worker.reference_prompt({"version": 2, "transcript": {**metadata, "text": ""}}, {"transcript": metadata}), expected)

    def test_provider_specific_text_limit_preserves_qwen_bound(self):
        raw = {"text": "क" * 499 + "z"}
        self.assertEqual(worker.spoken_text(raw, limit=500), raw["text"])
        with self.assertRaises(worker.ProtocolError):
            worker.spoken_text(raw)
        delivery = {"version": 1, "emphasis": "none", "pauseMs": 0,
                    "substitutions": [{"from": "z", "to": "zz"}], "spokenText": raw["text"] + "z"}
        with self.assertRaises(worker.ProtocolError):
            worker.spoken_text({**raw, "script": delivery}, limit=500)

    def test_transcript_uses_only_private_verified_words_for_icl_mode(self):
        words = "These are the reference words."
        metadata = {"version": 1, "revision": 1, "language": "en", "sha256": hashlib.sha256(words.encode()).hexdigest()}
        ref = {"version": 2, "transcript": {**metadata, "text": words}}
        prompt, policy = worker.reference_prompt(ref, {"transcript": metadata, "text": "Do not use request text as reference"})
        self.assertEqual(prompt, {"x_vector_only_mode": False, "ref_text": words})
        self.assertEqual(policy, "qwen-reference-text-seed42-max250-v1")
        self.assertNotIn(words, str(metadata))

    def test_indic_transcripts_are_verified_but_excluded_from_qwen_text_conditioning(self):
        for language, words in [("hi", "मेरी आवाज़"), ("bn", "আমার কণ্ঠ")]:
            metadata = {"version": 1, "revision": 4, "language": language,
                        "sha256": hashlib.sha256(words.encode()).hexdigest()}
            ref = {"version": 2, "transcript": {**metadata, "text": words}}
            self.assertEqual(worker.reference_prompt(ref, {"transcript": metadata}),
                             ({"x_vector_only_mode": True}, "qwen-default-seed42-max250-v1"))
            with self.assertRaises(worker.ProtocolError):
                worker.reference_prompt(ref, {"transcript": {**metadata, "revision": 3}})

    def test_missing_stale_malformed_transcripts_fail_before_inference(self):
        words = "Exact words"
        metadata = {"version": 1, "revision": 1, "language": "en", "sha256": hashlib.sha256(words.encode()).hexdigest()}
        ref = {"version": 2, "transcript": {**metadata, "text": words}}
        for expected in [{}, {"transcript": {**metadata, "revision": 2}}, {"transcript": {**metadata, "sha256": "a"*64}}]:
            with self.assertRaises(worker.ProtocolError): worker.reference_prompt(ref, expected)
        for patch in [{"text": "changed"}, {"text": "x"*1001}, {"text": "\x00"}, {"revision": True}, {"language": "fr"}, {"text": " padded "}]:
            with self.assertRaises(worker.ProtocolError): worker.reference_prompt({**ref, "transcript": {**ref["transcript"], **patch}}, {"transcript": metadata})
        with self.assertRaises(worker.ProtocolError): worker.reference_prompt({"version": 2}, {})

    def test_cap_is_not_success_even_when_the_waveform_would_be_shorter_than_20s(self):
        capped = types.SimpleNamespace(sequences=Sequence([5] * 250))
        self.assertFalse(worker.ended_with_eos(capped, 2150))

    def test_only_an_actual_final_eos_completes_the_single_result(self):
        for tokens, expected in [([], False), ([2150, 5], False), ([5, 2150], True)]:
            self.assertEqual(worker.ended_with_eos(types.SimpleNamespace(sequences=Sequence(tokens)), 2150), expected)
        self.assertFalse(worker.ended_with_eos(object(), 2150))

    def test_changed_missing_or_linked_weights_are_rejected_before_inference(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = root / "model"
            model.mkdir()
            file = model / "weight.safetensors"
            pinned = {"files": [{"path": file.name, "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}]}
            with self.assertRaises(ValueError):
                worker.verify_model(root, pinned)
            file.write_bytes(b"abc")
            worker.verify_model(root, pinned)
            file.write_bytes(b"xyz")
            with self.assertRaises(ValueError):
                worker.verify_model(root, pinned)

    def test_cold_imports_overlap_hashing_and_warm_cues_still_revalidate(self):
        hashing, importing = threading.Event(), threading.Event()
        cold, first, second = {}, {}, {}

        def verify(root, spec, previous=None):
            if previous is cold:
                self.assertTrue(importing.is_set())
                return first
            if previous is not None:
                self.assertIs(previous, first)
                return second
            hashing.set()
            self.assertTrue(importing.wait(5))
            return cold

        def prepare():
            importing.set()
            self.assertTrue(hashing.wait(5))

        with patch.object(worker, "verify_model", side_effect=verify) as checks, \
                patch.object(worker, "import_offline_runtime", side_effect=prepare) as imports:
            self.assertIs(worker.verify_for_inference(None, {}), first)
            self.assertIs(worker.verify_for_inference(None, {}, first), second)
            self.assertEqual(checks.call_count, 3)
            imports.assert_called_once_with()

    def test_failed_cold_check_is_propagated_even_when_import_succeeds(self):
        with patch.object(worker, "verify_model", side_effect=worker.ProtocolError("invalid")), \
                patch.object(worker, "import_offline_runtime"):
            with self.assertRaisesRegex(worker.ProtocolError, "invalid"):
                worker.verify_for_inference(None, {})

    def test_replacement_during_import_is_rejected_after_successful_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            weight = root / "model" / "weight"
            weight.parent.mkdir()
            weight.write_bytes(b"abc")
            pinned = {"files": [{"path": weight.name, "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}]}
            verified = threading.Event()
            original = worker.verify_model

            def verify(*args):
                result = original(*args)
                verified.set()
                return result

            def replace():
                self.assertTrue(verified.wait(5))
                other = weight.with_name("other")
                other.write_bytes(b"xyz")
                other.replace(weight)

            with patch.object(worker, "verify_model", side_effect=verify), \
                    patch.object(worker, "import_offline_runtime", side_effect=replace):
                with self.assertRaises(worker.ProtocolError):
                    worker.verify_for_inference(root, pinned)

    def test_warm_validation_reuses_only_the_same_unchanged_verified_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = root / "model"
            model.mkdir()
            file = model / "weight"
            file.write_bytes(b"abc")
            pinned = {"files": [{"path": file.name, "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}]}
            with patch.object(worker, "stream_digest", wraps=worker.stream_digest) as hashed:
                verified = worker.verify_model(root, pinned)
                worker.verify_model(root, pinned, verified)
                self.assertEqual(hashed.call_count, 1)
                # Replacement has the same size and last-write timestamp.
                stamp = file.stat()
                other = model / "other"
                other.write_bytes(b"xyz")
                os.utime(other, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
                other.replace(file)
                with self.assertRaises(worker.ProtocolError):
                    worker.verify_model(root, pinned, verified)
                self.assertEqual(hashed.call_count, 2)

    def test_matching_pinned_content_links_across_packs_with_independent_lifetimes(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            design = base / "voice-design"
            (base / "model").mkdir()
            (design / "model").mkdir(parents=True)
            source = base / "model" / "base-tokenizer"
            output = design / "model" / "design-tokenizer"
            source.write_bytes(b"shared")
            try:
                os.link(source, output)
            except OSError as error:
                self.skipTest("Hard links unavailable on the test volume: " + str(error))
            output.unlink()
            output.write_bytes(b"shared")  # upgrade an old separate installation
            identity = {"size": 6, "sha256": hashlib.sha256(b"shared").hexdigest(), "url": "unused"}
            pinned = {"files": [{"path": output.name, **identity}]}
            peers = {"files": [{"path": source.name, **identity}]}
            with patch.object(worker.urllib.request, "urlopen", side_effect=AssertionError("unexpected download")):
                worker.install_model(design, pinned, base, peers)
                self.assertTrue(output.samefile(source))
                worker.install_model(design, pinned, base, peers)
                source.unlink()
                self.assertEqual(output.read_bytes(), b"shared")

    def test_warm_validation_detects_in_place_rewrite_with_restored_timestamp(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "model").mkdir()
            file = root / "model" / "weight"
            file.write_bytes(b"abc")
            pinned = {"files": [{"path": "weight", "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}]}
            verified = worker.verify_model(root, pinned)
            old = file.stat()
            time.sleep(.02)  # Windows can batch timestamp precision to one timer tick.
            file.write_bytes(b"xyz")
            os.utime(file, ns=(old.st_atime_ns, old.st_mtime_ns))
            with self.assertRaises(worker.ProtocolError):
                worker.verify_model(root, pinned, verified)

    def test_unavailable_change_time_always_requires_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "model").mkdir()
            file = root / "model" / "weight"
            file.write_bytes(b"abc")
            pinned = {"files": [{"path": "weight", "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}]}
            with patch.object(worker, "file_identity", return_value=worker.FileIdentity(1, 1, 3, 42, None)):
                verified = worker.verify_model(root, pinned)
                file.write_bytes(b"xyz")
                with self.assertRaises(worker.ProtocolError):
                    worker.verify_model(root, pinned, verified)

    def test_volume_without_hardlinks_copies_verified_peer_without_network(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "model").mkdir()
            source = root / "model" / "weight"
            source.write_bytes(b"abc")
            pinned = {"files": [{"path": "weight", "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest(), "url": "unused"}]}
            with patch.object(worker.os, "link", side_effect=OSError("unsupported")), patch.object(
                    worker.urllib.request, "urlopen", side_effect=AssertionError("unexpected download")):
                worker.install_model(root / "voice-design", pinned, root, pinned)
            copy = root / "voice-design" / "model" / "weight"
            self.assertFalse(source.samefile(copy))
            self.assertEqual(copy.read_bytes(), b"abc")

    def test_failed_repair_preserves_both_packs_and_drops_partial_stage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            design = root / "voice-design"
            (root / "model").mkdir()
            (design / "model").mkdir(parents=True)
            source = root / "model" / "weight"
            target = design / "model" / "weight"
            source.write_bytes(b"bad")
            stage = target.with_suffix(".download")
            try:
                os.link(source, target)
                os.link(source, stage)  # simulate a force-killed previous installer
            except OSError:
                target.write_bytes(b"bad")
                stage.write_bytes(b"partial")
            pinned = {"files": [{"path": "weight", "size": 3, "sha256": hashlib.sha256(b"new").hexdigest(), "url": "unused"}]}
            with patch.object(worker.urllib.request, "urlopen", return_value=io.BytesIO(b"truncated-too-long")):
                with self.assertRaises(worker.ProtocolError):
                    worker.install_model(design, pinned, root, pinned)
            self.assertEqual(target.read_bytes(), b"bad")
            self.assertEqual(source.read_bytes(), b"bad")
            self.assertFalse(stage.exists())
            with patch.object(worker.urllib.request, "urlopen", return_value=io.BytesIO(b"new")):
                worker.install_model(design, pinned, root, pinned)
            self.assertEqual(target.read_bytes(), b"new")
            self.assertEqual(source.read_bytes(), b"bad")

    def test_checked_json_publication_preserves_utf8_and_replaces_stage(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "result.json"
            worker.write_json(file, {"success": True, "label": "\u03b1"})
            self.assertIn('"success": true', file.read_text(encoding="utf-8"))
            self.assertFalse(file.with_suffix(".pending").exists())


if __name__ == "__main__":
    unittest.main()

"""Protocol tests; real model/file/UI evidence is recorded separately."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
import types
import unittest
from contextlib import nullcontext
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("voice_clone", Path(__file__).with_name("voice_clone.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class RuntimeTests(unittest.TestCase):
    def test_offline_runtime_import_cannot_use_a_hub_login(self):
        environment = {"HF_TOKEN": "fixture", "HF_TOKEN_PATH": "fixture-path",
                       "HUGGING_FACE_HUB_TOKEN": "old-fixture", "HF_HUB_DISABLE_IMPLICIT_TOKEN": "0",
                       "HF_HOME": "custom-cache", "TMPDIR": "custom-temp"}
        with patch.dict(os.environ, environment), patch.dict(worker.sys.modules, {
                "torch": types.ModuleType("torch"), "qwen_tts": types.SimpleNamespace(Qwen3TTSModel=object)}):
            worker.import_offline_runtime()
            for key in ("HF_TOKEN", "HF_TOKEN_PATH", "HUGGING_FACE_HUB_TOKEN"):
                self.assertNotIn(key, os.environ)
            self.assertEqual(os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")
            self.assertEqual(os.environ["HF_HOME"], "custom-cache")
            self.assertEqual(os.environ["TMPDIR"], "custom-temp")

    def test_cpu_wheel_lock_selection(self):
        for system, arch, minors, target in (
                ("win32", "AMD64", (13,), "windows"),
                ("darwin", "arm64", (11, 12, 13), "macos"),
                ("linux", "x86_64", (11, 12, 13), "linux")):
            self.assertEqual(worker.manifest()["pythonByPlatform"][target], [f"3.{minor}" for minor in minors])
            for minor in minors:
                with self.subTest(system=system, minor=minor), \
                        patch.object(worker.platform, "machine", return_value=arch), \
                        patch.object(worker.platform, "mac_ver", return_value=("14.0", (), "arm64")), \
                        patch.object(worker.sys, "platform", system), \
                        patch.object(worker.sys, "version_info", (3, minor)):
                    lock = worker.runtime_requirements()
                    self.assertEqual(lock.name, f"voice-clone-requirements-{target}-cpu.txt")
                    entries = [line for line in lock.read_text("utf-8").replace("\\\n", "").splitlines()
                               if line.strip() and not line.lstrip().startswith("#")]
                    self.assertTrue(any(line.startswith("qwen-tts==0.1.1 ") for line in entries))
                    self.assertTrue(all(re.fullmatch(r'[\w.-]+==[^\s;]+(?:; python_version [>=]= "3\.\d+")?'
                                                     r"(?:\s+--hash=sha256:[a-f0-9]{64})+", line)
                                        for line in entries))
                    torch = "2.10.0" if target == "macos" else "2.10.0+cpu"
                    for package in ("torch", "torchaudio"):
                        self.assertTrue(any(line.startswith(f"{package}=={torch} ") for line in entries))

    def test_unsupported_systems_stop_before_creating_files(self):
        for system, arch, minor in (("win32", "AMD64", 12), ("darwin", "x86_64", 12),
                                    ("linux", "aarch64", 12), ("linux", "x86_64", 10),
                                    ("darwin", "arm64", 14)):
            with self.subTest(system=system, arch=arch, minor=minor), \
                    patch.object(worker.platform, "machine", return_value=arch), \
                    patch.object(worker.sys, "platform", system), \
                    patch.object(worker.sys, "version_info", (3, minor)), \
                    self.assertRaises(worker.ProtocolError):
                worker.setup(None)

    def test_macos_version_checked_before_creating_files(self):
        for version in ("13.7.5", "", "unknown"):
            with self.subTest(version=version), \
                    patch.object(worker.platform, "machine", return_value="arm64"), \
                    patch.object(worker.platform, "mac_ver", return_value=(version, (), "arm64")), \
                    patch.object(worker.sys, "platform", "darwin"), \
                    patch.object(worker.sys, "version_info", (3, 12)), \
                    self.assertRaisesRegex(worker.ProtocolError, "macOS 14"):
                worker.setup(None)

    def test_setup_uses_only_isolated_wheels_and_checks_them_before_model_download(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.dict(os.environ, {"HF_TOKEN": "fixture", "HF_TOKEN_PATH": "fixture-path",
                                         "HUGGING_FACE_HUB_TOKEN": "old-fixture"}), \
                patch.object(worker.subprocess, "run") as run, \
                patch.object(worker, "install_model") as install, \
                patch.object(worker.shutil, "disk_usage", return_value=types.SimpleNamespace(free=20 * 1024**3)), \
                patch.object(worker, "runtime_requirements", return_value=Path(__file__).with_name(
                    "voice-clone-requirements-macos-cpu.txt")) as lock:
            root = Path(directory).resolve()
            worker.setup(root)
            create, wheels, check, probe = run.call_args_list
            self.assertIn("--copies", create.args[0])
            self.assertEqual(create.args[0][-1], str(root / "env"))
            self.assertEqual(os.environ["HF_TOKEN"], "fixture")
            for step in (create, wheels, check, probe):
                env = step.kwargs["env"]
                self.assertEqual(step.kwargs["stdin"], worker.subprocess.DEVNULL)
                self.assertFalse({"HF_TOKEN", "HF_TOKEN_PATH", "HUGGING_FACE_HUB_TOKEN"}.intersection(env))
                self.assertEqual(env["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")
                self.assertEqual(Path(env["HF_HOME"]).parent, Path(env["TMPDIR"]))
            for step in (wheels, check, probe):
                self.assertEqual(Path(step.args[0][0]).parent.parent, root / "env")
                self.assertIn("-I", step.args[0])
                self.assertEqual(Path(step.kwargs["env"]["TMPDIR"]).parent, root / ".openstudio-qwen-repair")
                self.assertTrue(step.kwargs["check"])
            for flag in ("--require-hashes", "--only-binary=:all:", "--isolated", "--require-virtualenv", "--no-cache-dir"):
                self.assertIn(flag, wheels.args[0])
            self.assertEqual(wheels.args[0][-1], str(lock.return_value))
            self.assertEqual(check.args[0][-1], "check")
            self.assertEqual(probe.args[0][-1], "--check-imports")
            install.assert_called_once()
            ready = json.loads((root / "ready.json").read_text())
            self.assertEqual(ready["requirementsSha256"], worker.digest(lock.return_value))
            install.reset_mock()
            run.side_effect = [None, worker.subprocess.CalledProcessError(1, "pip")]
            with self.assertRaisesRegex(worker.ProtocolError, "pinned cloning wheels"):
                worker.setup(root)
            self.assertEqual(json.loads((root / "ready.json").read_text()), ready)
            self.assertFalse((root / ".openstudio-qwen-repair").exists())
            install.assert_not_called()

    def test_repair_across_python_minors_restores_on_failure_and_drops_old_aliases_on_success(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            env, ready = root / "env", root / "ready.json"
            old = env / "bin" / "python"
            old.parent.mkdir(parents=True)
            old.write_bytes(b"3.11")
            (env / "pyvenv.cfg").write_text("version = 3.11.9")
            (env / "old-package").touch()
            spec = worker.manifest()
            previous = {"version": 1, "id": spec["id"], "revision": spec["revision"]}
            worker.write_json(ready, previous)
            for file in ("model/weight", "voice-design/peer", "notes"):
                (root / file).parent.mkdir(exist_ok=True)
                (root / file).write_bytes(b"keep")
            for fail in (True, False):
                try:
                    with worker.fresh_runtime(root, spec):
                        self.assertFalse(old.exists())
                        self.assertFalse(ready.exists())
                        old.parent.mkdir()
                        old.write_bytes(b"3.12")
                        if fail:
                            raise RuntimeError("stopped")
                        worker.write_json(ready, {**previous, "createdAt": 1})
                except RuntimeError as error:
                    self.assertTrue(fail)
                    self.assertEqual(str(error), "stopped")
                self.assertEqual(old.read_bytes(), b"3.11" if fail else b"3.12")
                self.assertEqual((env / "old-package").exists(), fail)
                self.assertEqual(json.loads(ready.read_text()), previous if fail else {**previous, "createdAt": 1})
                for file in ("model/weight", "voice-design/peer", "notes"):
                    self.assertEqual((root / file).read_bytes(), b"keep")

    def test_interrupted_repair_recovers_only_its_own_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            env, backup = root / "env", root / ".openstudio-qwen-repair"
            env.mkdir()
            (env / "notes").write_bytes(b"keep")
            with self.assertRaisesRegex(worker.ProtocolError, "Unrecognized cloning environment"), \
                    worker.fresh_runtime(root, worker.manifest()):
                self.fail("unexpected adoption")
            backup.mkdir()
            with self.assertRaisesRegex(worker.ProtocolError, "Unrecognized cloning backup"):
                worker.recover_runtime(root, backup)
            env.rename(backup / "env")
            (backup / "ready.json").write_bytes(b"original")
            (backup / worker.RUNTIME_OWNER).write_bytes(b"a" * 32)
            env.mkdir()
            (env / worker.RUNTIME_OWNER).write_bytes(b"a" * 32)
            (env / "incomplete").touch()
            worker.recover_runtime(root, backup)
            self.assertFalse((env / "incomplete").exists())
            self.assertEqual((env / "notes").read_bytes(), b"keep")
            self.assertEqual((root / "ready.json").read_bytes(), b"original")
            self.assertFalse(backup.exists())

    def test_low_space_first_install_leaves_no_environment_or_ready_record(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(worker, "runtime_requirements"), \
                patch.object(worker.shutil, "disk_usage", return_value=types.SimpleNamespace(free=1)), \
                patch.object(worker.subprocess, "run") as run:
            root = Path(directory).resolve()
            (root / "notes").write_bytes(b"keep")
            with self.assertRaisesRegex(worker.ProtocolError, "12 GiB"):
                worker.setup(root)
            self.assertEqual(list(root.iterdir()), [root / "notes"])
            run.assert_not_called()

    def test_generation_rejects_a_different_platform_lock_before_imports(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(worker, "runtime_requirements", return_value=Path(__file__).with_name(
                    "voice-clone-requirements-macos-cpu.txt")), \
                patch.object(worker, "verify_for_inference") as load:
            root = Path(directory).resolve()
            manifest = worker.manifest()
            worker.write_json(root / "ready.json", {
                "id": manifest["id"], "revision": manifest["revision"],
                "requirementsSha256": worker.digest(Path(__file__).with_name("voice-clone-requirements-linux-cpu.txt"))
            })
            with self.assertRaisesRegex(worker.ProtocolError, "runtime identity"):
                worker.generate(root, {"language": "English"}, None, None)
            load.assert_not_called()


class PrivateReferenceTests(unittest.TestCase):
    @staticmethod
    def frame(payload):
        return str(len(payload)).encode("ascii") + b"\n" + payload

    def test_unicode_byte_count_and_consecutive_records_preserve_next_id(self):
        records = [{"label": "মীরা", "transcript": {"text": "You’re here!"}},
                   {"label": "Zoë", "transcript": {"text": "OpenStudio 🎧"}}]
        stream = io.BytesIO(b"".join(
            key + b"\n" + self.frame(json.dumps(record, ensure_ascii=False).encode("utf-8"))
            for key, record in zip((b"a" * 32, b"b" * 32), records)))
        for key, expected in zip((b"a" * 32, b"b" * 32), records):
            self.assertEqual(stream.readline(), key + b"\n")
            self.assertEqual(worker.read_private_reference(stream), expected)
        self.assertEqual(stream.read(), b"")

    def test_invalid_sizes_fail_without_reading_payload(self):
        for header in (b"", b"0\n", b"+2\n", b"-1\n", b"02\n", b"2 \n", b"3.5\n",
                       b"2", b"2\r\n", b"8388609\n", b"10000000\n"):
            with self.subTest(header=header), self.assertRaisesRegex(worker.ProtocolError, "record size"):
                worker.read_private_reference(io.BytesIO(header))
        stream = io.BytesIO(b"8388609\nsecret")
        with self.assertRaises(worker.ProtocolError):
            worker.read_private_reference(stream)
        self.assertEqual(stream.read(), b"secret")

    def test_incomplete_record_is_rejected_even_if_partial_json_parses(self):
        with self.assertRaisesRegex(worker.ProtocolError, "Incomplete"):
            worker.read_private_reference(io.BytesIO(b"3\n{}"))

    def test_malformed_or_non_object_records_use_a_fixed_error(self):
        for payload in (b'{"private"', b'{"text":"\xff"}', b'null', b'[]', b'"private"', b'{}{}'):
            with self.subTest(payload=payload), self.assertRaisesRegex(
                    worker.ProtocolError, r"^Invalid private voice record\.$"):
                worker.read_private_reference(io.BytesIO(self.frame(payload)))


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
    def start_session(self, *sequences):
        torch = Mock()
        torch.inference_mode = nullcontext
        torch.get_rng_state.side_effect = ["loaded", "prompt"]
        torch.Generator.return_value.manual_seed.return_value.get_state.return_value = "retry"
        pinned = Mock()
        model = pinned.from_pretrained.return_value
        model.model.config.talker_config.codec_eos_token_id = 2150
        model.model.talker.generate.side_effect = [
            tokens if isinstance(tokens, Exception) else types.SimpleNamespace(sequences=Sequence(tokens))
            for tokens in sequences
        ]
        def generate_voice_clone(**kwargs):
            model.model.talker.generate()
            return ["audio"], 24000
        model.generate_voice_clone.side_effect = generate_voice_clone
        with patch.object(worker, "import_offline_runtime", return_value=(torch, pinned)):
            session = worker.ModelSession()
            session.load(Path("."), {})
        modules = patch.dict("sys.modules", {"torch":torch})
        modules.start()
        self.addCleanup(modules.stop)
        return session, torch, model

    def test_only_full_cap_retries_once_without_changing_next_cue(self):
        session, torch, model = self.start_session([1]*250, [7,2150], [8,2150])
        phrase = "Click the S button on the Drums track."
        self.assertEqual(session.generate(phrase, "English", "ref", {}, b"key"), ((["audio"],24000), True))
        self.assertEqual(session.generate("Next line.", "English", "ref", {}, b"key"), ((["audio"],24000), False))
        first, second, last = [c.kwargs for c in model.generate_voice_clone.call_args_list]
        self.assertEqual(first, dict(text=phrase, language="English", max_new_tokens=250,
                                     voice_clone_prompt=model.create_voice_clone_prompt.return_value))
        self.assertEqual(second, dict(first, temperature=0.65))
        self.assertEqual(last, dict(first, text="Next line."))
        model.create_voice_clone_prompt.assert_called_once()
        torch.Generator.return_value.manual_seed.assert_called_once_with(43)
        self.assertEqual([c.args[0] for c in torch.set_rng_state.call_args_list],
                         ["loaded", "prompt", "retry", "prompt"])

    def test_no_partial_result_or_third_attempt(self):
        session, _, model = self.start_session([3]*250, [4]*250, [2150])
        with self.assertRaisesRegex(worker.ProtocolError, "twice"):
            session.generate("A.", "English", "ref", {}, b"key")
        self.assertEqual(model.generate_voice_clone.call_count, 2)

    def test_no_retry_for_malformed_output_or_provider_error(self):
        for tokens in ([], [3]*249, [3]*251, RuntimeError("provider failed")):
            session, torch, model = self.start_session(tokens, [2150])
            with self.assertRaises((worker.ProtocolError, RuntimeError)):
                session.generate("A.", "English", "ref", {}, b"key")
            self.assertEqual(model.generate_voice_clone.call_count, 1)
            torch.Generator.assert_not_called()

    def test_eos_at_limit_does_not_retry(self):
        session, _, model = self.start_session([5]*249+[2150])
        self.assertFalse(session.generate("A.", "English", "ref", {}, b"key")[1])
        self.assertEqual(model.generate_voice_clone.call_count, 1)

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

"""Offline contract tests. Synthesis doubles exercise routing and WAV publication, never model quality."""
import base64
from contextlib import nullcontext
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import indic_speech as worker
import indic_speech_install as install
import indic_speech_engines as engines
import voice_clone


class PackTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.spec = install.spec_for("indicf5-local")

    def test_hub_login_uses_active_location_and_respects_disabled_credentials(self):
        xdg = self.root / "huggingface"
        xdg.mkdir()
        (xdg / "token").write_text("cache-fixture\n")
        (self.root / "token").write_text("home-fixture")
        override = self.root / "fixture"
        override.write_text("path-fixture")
        with patch.dict(install.os.environ, {"XDG_CACHE_HOME": str(self.root)}, clear=True):
            self.assertEqual(install.hub_read_token(), "cache-fixture")
            install.os.environ["HF_HOME"] = str(self.root)
            self.assertEqual(install.hub_read_token(), "home-fixture")
            install.os.environ["HF_TOKEN_PATH"] = str(override)
            self.assertEqual(install.hub_read_token(), "path-fixture")
            install.os.environ["HF_TOKEN"] = "session-fixture"
            self.assertEqual(install.hub_read_token(), "session-fixture")
            install.os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
            self.assertEqual(install.hub_read_token(), "")

    def test_hub_denial_distinguishes_anonymous_and_authenticated_downloads(self):
        url = install.asset_url(self.spec, "model.safetensors")
        for token, message in (("", "without a Hugging Face sign-in"), ("fixture-only", "current sign-in")):
            for code in (401, 403):
                with self.subTest(code=code, authenticated=bool(token)), patch.object(install, "hub_read_token", return_value=token), \
                        patch.object(install.urllib.request, "build_opener") as opener:
                    opener.return_value.open.side_effect = install.urllib.error.HTTPError(url, code, "denied", {}, None)
                    with self.assertRaisesRegex(worker.ProtocolError, message) as failure:
                        install.open_url(url)
                    self.assertNotIn("fixture-only", str(failure.exception))
                    request = opener.return_value.open.call_args.args[0]
                    self.assertEqual(request.has_header("Authorization"), bool(token))

    def test_package_host_does_not_read_hub_credentials(self):
        with patch.object(install, "hub_read_token") as login, patch.object(install.urllib.request, "build_opener") as opener:
            install.open_url("https://pypi.org/simple/")
            login.assert_not_called()
            self.assertFalse(opener.return_value.open.call_args.args[0].has_header("Authorization"))

    def test_only_downloader_keeps_login_during_install_and_probe(self):
        credentials = {key: "test-only" for key in (
            "HF_TOKEN", "HF_TOKEN_PATH", "HF_STORED_TOKENS_PATH", "HUGGING_FACE_HUB_TOKEN",
            "HUGGINGFACE_HUB_TOKEN", "HF_HUB_TOKEN", "HUGGINGFACE_TOKEN", "HUGGINGFACEHUB_API_TOKEN")}
        inherited = dict(credentials, HF_HUB_DISABLE_IMPLICIT_TOKEN="0", HF_HOME="external-cache",
                         HF_HUB_CACHE="external-hub", HUGGINGFACE_HUB_CACHE="old-hub")
        with patch.dict(install.os.environ, inherited), \
             patch.object(install, "python_command", return_value=[sys.executable]), \
             patch.object(install.subprocess, "run") as run, \
             patch.object(install.subprocess, "check_output", return_value=b"[]") as listing:
            python, _ = install.install_env(self.root / "env", {**self.spec, "sources": {}}, "cpu")
            steps = [*run.call_args_list, listing.call_args]
            def probe(*args, **kwargs):
                install.write_json(self.root / "probe.json", {"success": True})
                return SimpleNamespace(returncode=0)
            run.side_effect = probe
            install.probe_installation(python, self.root, "indicf5-local")
            self.assertNotIn("stdin", run.call_args.kwargs)  # the private inventory socket
            for step in [*steps, run.call_args]:
                env = step.kwargs["env"]
                self.assertFalse(credentials.keys() & env.keys())
                self.assertEqual(env["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")
                self.assertEqual(Path(env["HF_HOME"]), self.root / "pip-work/hf")
                for key in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE"):
                    self.assertEqual(Path(env[key]), Path(env["HF_HOME"]) / "hub")
            self.assertEqual(install.hub_read_token(), "test-only")
            for name, value in inherited.items():
                self.assertEqual(install.os.environ[name], value)

    def test_generation_removes_hub_login_before_entering_offline_mode(self):
        inherited = {"HF_TOKEN": "fixture", "HF_TOKEN_PATH": "fixture-file", "HUGGING_FACE_HUB_TOKEN": "old",
                     "HF_HUB_DISABLE_IMPLICIT_TOKEN": "0", "TMPDIR": str(self.root), "HF_HOME": "external-cache"}
        def offline():
            self.assertFalse({"HF_TOKEN", "HF_TOKEN_PATH", "HUGGING_FACE_HUB_TOKEN"} & worker.os.environ.keys())
            self.assertEqual(worker.os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")
            self.assertEqual(worker.os.environ["TMPDIR"], str(self.root))
            self.assertEqual(worker.os.environ["HF_HOME"], "external-cache")
        with patch.dict(worker.os.environ, inherited), patch.object(worker.sys, "addaudithook"), \
             patch.object(worker.engines, "offline", side_effect=offline) as enter_offline:
            worker.private_process()
            enter_offline.assert_called_once()

    @unittest.skipIf(sys.platform == "win32", "POSIX interpreter links")
    def test_setup_resolves_python_link_before_venv_copies(self):
        link = self.root / "python3.11"
        link.symlink_to(sys.executable)
        expected = [str(Path(sys.executable).resolve())]
        with patch.object(install.sys, "version_info", (3, 11)), patch.object(install.sys, "executable", str(link)):
            self.assertEqual(install.python_command(), expected)
        with patch.object(install.sys, "version_info", (3, 13)), patch.object(install.shutil, "which", return_value=str(link)), \
             patch.object(install.subprocess, "run", return_value=SimpleNamespace(returncode=0)):
            self.assertEqual(install.python_command(), expected)

    def test_setup_discovers_versioned_python_when_default_is_newer(self):
        name = "python3.11.exe" if sys.platform == "win32" else "python3.11"
        commands = {name: "C:/Python/bin/python3.11.exe" if sys.platform == "win32" else str(self.root / name)}
        with patch.object(install.sys, "version_info", (3, 13)), patch.object(install.shutil, "which", side_effect=commands.get), \
             patch.object(install.subprocess, "run", return_value=SimpleNamespace(returncode=0)) as probe:
            self.assertEqual(install.python_command(), [commands[name]])
        args, kwargs = probe.call_args
        self.assertEqual(args[0][:3], [commands[name], "-I", "-c"])
        self.assertIn("sys.version_info[:2] == (3,11)", args[0][-1])
        self.assertEqual(kwargs["env"]["PYTHON_MANAGER_AUTOMATIC_INSTALL"], "false")
        self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)

    @unittest.skipIf(sys.platform == "win32", "POSIX private setup channel")
    def test_offline_probe_detaches_stdin_after_verification_before_loading_models(self):
        # Check a real descriptor in a disposable process. The second byte is
        # available to the checker but must never reach the loaded engine.
        test = """
import os, sys
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import indic_speech as worker
def verify(*args):
    assert os.read(0, 1) == b'a'
    return {'device':'cpu'}, {}
def load(*args):
    assert os.read(0, 1) == b''
    assert not os.get_inheritable(0)
    return True
with patch.object(worker, 'verify', verify), patch.object(worker.engines, 'load', load):
    session = worker.Session(Path('.'), 'banglabox-local')
    session.load(setup_probe=True)
    assert session.engine is True
"""
        subprocess.run([sys.executable, "-I", "-B", "-c", test, str(Path(__file__).resolve().parent)],
                       input=b"ab", check=True, timeout=20)

    def test_install_probe_requires_fresh_success_and_reports_only_fixed_errors(self):
        report = self.root / "probe.json"
        for code, reply, error in (
            (0, {"success": True}, None),
            (0, None, "offline model-load check"),
            (1, {"error": "Installed speech pack files changed. Run setup again."}, "files changed"),
            (1, {"probeImport": {"module": "some.lib", "symbol": "MissingName", "caller": "loader"}},
             "module=some.lib, symbol=MissingName, caller=loader"),
            (1, {"probeImport": {"module": "C:/a/private/path"}}, "offline model-load check"),
            (1, {"error": "private provider output"}, "offline model-load check"),
        ):
            with self.subTest(code=code, reply=reply):
                install.write_json(report, {"success": True})

                def run_probe(*args, **kwargs):
                    self.assertFalse(report.exists())
                    if reply is not None:
                        install.write_json(report, reply)
                    return SimpleNamespace(returncode=code)

                with patch.object(install.subprocess, "run", side_effect=run_probe):
                    if error:
                        with self.assertRaisesRegex(worker.ProtocolError, error):
                            install.probe_installation(sys.executable, self.root, "banglabox-local")
                    else:
                        install.probe_installation(sys.executable, self.root, "banglabox-local")
                self.assertFalse(report.exists())

    def test_fresh_indicf5_install_constrains_arrow_for_pinned_numpy(self):
        with patch.object(install, "python_command", return_value=[sys.executable]), \
             patch.object(install.subprocess, "run") as run, \
             patch.object(install.subprocess, "check_output", return_value=b"[]") as listing:
            for provider in ("indicf5-local", "banglabox-local"):
                spec = {**install.spec_for(provider), "sources": {}}
                install.install_env(self.root / "env", spec, "cuda")
                self.assertTrue(all(call.kwargs["stdin"] == subprocess.DEVNULL for call in run.call_args_list))
                self.assertEqual(listing.call_args.kwargs["stdin"], subprocess.DEVNULL)
                args = next(call.args[0] for call in run.call_args_list if "--no-build-isolation" in call.args[0])
                self.assertEqual("pyarrow==" + install.INDICF5_ARROW_VERSION in args, provider == "indicf5-local")
                run.reset_mock()

    def install_small_receipt(self):
        records = []
        for name in self.spec["required"]:
            path = self.root / "model" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(name.encode())
            records.append({"path": name, "size": path.stat().st_size, "sha256": install.digest(path)})
        ready = {"version": 1, "id": "indicf5-local", "revision": self.spec["revision"], "device": "cpu",
                 "requirementsSha256": install.digest(install.MANIFEST), "files": records}
        install.write_json(self.root / "ready.json", ready)
        install.seal_receipt(self.root)

    @unittest.skipUnless(sys.platform == "win32", "Windows DPAPI installation inventory")
    def test_receipt_warm_verification_and_unlisted_code(self):
        self.install_small_receipt()
        _, state = install.verify(self.root, "indicf5-local")
        self.assertEqual(state, install.verify(self.root, "indicf5-local", state)[1])
        extra = self.root / "model/f5_tts/sitecustomize.py"
        extra.write_text("pass")
        with self.assertRaisesRegex(worker.ProtocolError, "files changed"):
            install.verify(self.root, "indicf5-local", state)
        extra.unlink()
        asset = self.root / "model" / self.spec["required"][0]
        asset.write_bytes(b"x" * asset.stat().st_size)
        with self.assertRaisesRegex(worker.ProtocolError, "checksum"):
            install.verify(self.root, "indicf5-local", state)
        receipt = self.root / "ready.json"
        tampered = json.loads(receipt.read_bytes())
        tampered["files"][0]["sha256"] = install.digest(asset)
        install.write_json(receipt, tampered)
        with self.assertRaisesRegex(worker.ProtocolError, "protected speech installation inventory changed"):
            install.verify(self.root, "indicf5-local")

    def test_snapshot_copies_only_selected_and_authenticates_git_and_lfs(self):
        source = self.root / "source"
        source.mkdir()
        assets = {"test.py": b"pass", "weights.bin": b"12345"}
        for name, data in assets.items():
            (source / name).write_bytes(data)
        (source / "untrusted.py").write_text("ignored")
        git = hashlib.sha1(b"blob 4\x00pass").hexdigest()
        metadata = {"sha": "1" * 40, "siblings": [
            {"rfilename": "test.py", "size": 4, "blobId": git},
            {"rfilename": "untrusted.py", "size": 7},
            {"rfilename": "weights.bin", "lfs": {"size": 5, "sha256": hashlib.sha256(b"12345").hexdigest()}}]}
        spec = {"repository": "owner/model", "revision": "1" * 40, "files": list(assets)}
        with patch.object(install, "fetch_json", return_value=metadata):
            records = install.install_snapshot(self.root / "ok", spec, source)
            self.assertEqual({x["path"] for x in records}, set(assets))
            self.assertFalse((self.root / "ok/untrusted.py").exists())
            (source / "test.py").write_bytes(b"evil")
            with self.assertRaisesRegex(worker.ProtocolError, "content check"):
                install.install_snapshot(self.root / "bad", spec, source)
            metadata["sha"] = "0" * 40
            with self.assertRaisesRegex(worker.ProtocolError, "revision"):
                install.install_snapshot(self.root / "wrong", spec, source)

    def test_unpublished_probe_and_network_isolation(self):
        result = self.root / "probe.json"
        worker_path = Path(worker.__file__)
        child = subprocess.run([sys.executable, "-I", str(worker_path), "--provider", "indicf5-local", "--probe",
                                "--root", str(self.root), "--result", str(result)], capture_output=True)
        self.assertEqual(child.returncode, 1)
        self.assertFalse(json.loads(result.read_bytes())["success"])
        self.assertFalse((self.root / "ready.json").exists())
        snippet = ("import sys,socket; sys.path.insert(0,sys.argv[1]); import indic_speech as w; "
                   "w.private_process(); socket.getaddrinfo('localhost',80)")
        child = subprocess.run([sys.executable, "-I", "-c", snippet, str(worker_path.parent)], capture_output=True)
        self.assertNotEqual(child.returncode, 0)
        self.assertIn(b"attempted network access", child.stderr)

    def test_repair_copy_fallback_download_only_corruption_and_strict_import(self):
        spec = {"repository": "owner/test", "revision": "2" * 40, "files": ["checkpoint/adapter/*.bin"]}
        old = self.root / "old"
        (old / "adapter").mkdir(parents=True)
        (old / "adapter/a.bin").write_bytes(b"first")
        (old / "adapter/b.bin").write_bytes(b"wrong!")
        records = [{"path": "adapter/" + name, "size": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
                   for name, raw in (("a.bin", b"first"), ("b.bin", b"second"))]
        stats = {"reusedModelBytes": 0, "downloadedModelBytes": 0, "importedModelBytes": 0}
        with patch.object(install.os, "link", side_effect=OSError("cross-device")), \
             patch.object(install, "fetch_json", side_effect=AssertionError("unneeded metadata lookup")), \
             patch.object(install, "open_url", return_value=io.BytesIO(b"second")) as fetch:
            new = self.root / "new"
            result = install.install_snapshot(new, spec, previous=records, old_model=old, stats=stats)
            self.assertEqual(records, result)
            self.assertEqual(stats, {"reusedModelBytes": 5, "downloadedModelBytes": 6, "importedModelBytes": 0})
            self.assertEqual((new / "adapter/a.bin").read_bytes(), b"first")
            self.assertEqual((old / "adapter/b.bin").read_bytes(), b"wrong!")
            fetch.assert_called_once_with(install.asset_url(spec, "checkpoint/adapter/b.bin"))
            with self.assertRaisesRegex(worker.ProtocolError, "missing"):
                install.install_snapshot(self.root / "import", spec, old, previous=records, old_model=new, stats=stats)

    @unittest.skipUnless(sys.platform == "win32", "Windows setup")
    def test_interrupted_swap_restores_pack_before_preflight(self):
        provider = "indicf5-local"
        root = self.root / provider
        backup = self.root / (provider + ".previous")
        backup.mkdir()
        (backup / ".openstudio-pack").write_bytes(provider.encode("ascii"))
        (backup / "original").write_bytes(b"keep")
        with patch.object(install, "python_command", return_value=[sys.executable]), \
             patch.object(install.shutil, "disk_usage", return_value=Mock(free=0)), \
             patch.object(install, "install_snapshot", side_effect=AssertionError("unexpected download")):
            with self.assertRaisesRegex(worker.ProtocolError, "Insufficient"):
                install.setup(root, provider, None, "cpu")
            self.assertEqual((root / "original").read_bytes(), b"keep")
            self.assertFalse(backup.exists())
            root.rename(backup)
            with self.assertRaisesRegex(worker.ProtocolError, "snapshot"):
                install.setup(root, provider, self.root / "gone", "cuda")
            self.assertEqual((root / "original").read_bytes(), b"keep")
            backup.mkdir()
            (backup / "unrelated").write_bytes(b"keep")
            with self.assertRaisesRegex(worker.ProtocolError, "recovery"):
                install.setup(root, provider, None, "cpu")
            self.assertEqual((backup / "unrelated").read_bytes(), b"keep")

    def test_failed_probe_preserves_old_pack(self):
        # Stage real assets in a temporary pack; substitute its network, environment and probe.
        pack = self.root / "indicf5-local"
        pack.mkdir()
        (pack / ".openstudio-pack").write_bytes(b"indicf5-local")
        (pack / "ready.json").write_text('{"original":true}')
        entries = [{"path": name, "size": 1, "sha256": "1" * 64} for name in self.spec["required"]]
        with patch.object(install, "python_command", return_value=[sys.executable]), \
             patch.object(install.shutil, "disk_usage", return_value=Mock(free=20 * 1024**3)), \
             patch.object(install, "install_snapshot", side_effect=[entries, [], entries, []]), \
             patch.object(install, "install_env", return_value=(Path(sys.executable), {})), \
             patch.object(install.subprocess, "run", return_value=Mock(returncode=1)):
            if sys.platform != "win32":
                self.skipTest("Windows setup")
            with self.assertRaisesRegex(worker.ProtocolError, "model-load"):
                install.setup(pack, "indicf5-local", None, "cpu")
            self.assertEqual(list(self.root.iterdir()), [pack])
            backup = self.root / "indicf5-local.previous"
            backup.mkdir()
            (backup / ".openstudio-pack").write_bytes(b"indicf5-local")
            (backup / "original").write_bytes(b"keep")
            pending = pack.with_name("indicf5-local.qa-pending")
            with self.assertRaisesRegex(worker.ProtocolError, "model-load"):
                install.setup(pack, "indicf5-local", None, "cpu", retain_failed_probe=pending)
            self.assertEqual(install.installed_receipt(pending, "indicf5-local")["device"], "cpu")
        self.assertEqual(json.loads((pack / "ready.json").read_bytes()), {"original": True})
        self.assertEqual((backup / "original").read_bytes(), b"keep")
        self.assertEqual(set(self.root.iterdir()), {pack, backup, pending})


class WorkerTests(unittest.TestCase):
    def setUp(self):
        import numpy as np
        import soundfile as sf
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        words = "আমার নিজের কণ্ঠ।"
        transcript = {"version": 1, "revision": 1, "language": "bn", "sha256": hashlib.sha256(words.encode()).hexdigest()}
        raw = io.BytesIO()
        sample_rate = 24000
        sine = .1 * np.sin(220 * 2 * np.pi * np.arange(sample_rate * 4) / sample_rate)
        sf.write(raw, sine, sample_rate, format="WAV")
        self.expected = {"id": "1" * 32, "sha256": hashlib.sha256(raw.getvalue()).hexdigest(),
                         "label": "fixture", "rights": "own", "scope": "project", "evidence": "fixture",
                         "createdAt": 1, "start": 0, "duration": 4, "sampleRate": sample_rate, "transcript": transcript}
        self.ref = {**self.expected, "version": 2, "transcript": {**transcript, "text": words},
                    "audio": base64.b64encode(raw.getvalue()).decode("ascii")}
        self.path = self.root / (self.expected["id"] + ".voice")
        self.path.write_bytes(b"fixture")
        self.session = worker.Session(self.root, "indicf5-local")
        self.request = {"requestId": "2" * 32, "modelRevision": self.session.spec["revision"], "provider": "indicf5-local",
                        "clone": self.expected, "language": "Bengali", "rate": 1, "text": "বাংলা।"}

    def test_pronunciation_occurrences(self):
        script = {"version": 1, "emphasis": "none", "pauseMs": 0,
                  "substitutions": [{"from": "read", "to": "reed"},
                                    {"from": "read", "to": "red", "occurrence": 2}],
                  "spokenText": "reed red Read"}
        request = {"text": "read read Read", "script": script}
        self.assertEqual(worker.spoken_text(request), "reed red Read")
        script["substitutions"][1]["occurrence"] = 0
        with self.assertRaises(worker.ProtocolError):
            worker.spoken_text(request)

    def test_seed_and_pcm_headroom(self):
        import io
        import numpy as np
        import soundfile as sf
        self.assertEqual(worker.render_seed({}), 42)
        self.assertEqual(worker.render_seed({"seed": 0}), 0)
        for invalid in (-1, 2**31, True, "1", 1.5):
            with self.assertRaises(worker.ProtocolError):
                worker.render_seed({"seed": invalid})
        for amplitude in (.15, 1.35):
            tone = np.sin(np.arange(2400) * .12).astype("float32") * amplitude
            pcm, db, peak = worker.encode_take(tone, 24000)
            decoded, _ = sf.read(io.BytesIO(pcm))
            self.assertLess(peak, 1.)
            self.assertEqual(db == 0, amplitude == .15)
            np.testing.assert_allclose(decoded / 10**(db/20), tone, atol=5e-7)

    def test_language_transcript_and_ref_digest_gates(self):
        with patch.object(worker, "unprotect", return_value=self.ref):
            worker.authorized_reference(self.path, self.expected, "indicf5-local")
            self.ref["transcript"]["text"] += "!"
            with self.assertRaisesRegex(worker.ProtocolError, "transcript changed"):
                worker.authorized_reference(self.path, self.expected, "indicf5-local")
            self.ref.pop("transcript")
            self.expected.pop("transcript")
            self.ref["version"] = 1
            with self.assertRaisesRegex(worker.ProtocolError, "exact spoken words"):
                worker.authorized_reference(self.path, self.expected, "indicf5-local")
            worker.authorized_reference(self.path, self.expected, "banglabox-local")
            self.ref["audio"] = "AAAA"
            with self.assertRaisesRegex(worker.ProtocolError, "voice reference changed"):
                worker.authorized_reference(self.path, self.expected, "banglabox-local")
        bangla = worker.Session(self.root, "banglabox-local")
        req = {**self.request, "provider": bangla.provider, "modelRevision": bangla.spec["revision"], "language": "Hindi"}
        with self.assertRaisesRegex(worker.ProtocolError, "output language"):
            bangla.render(req, self.path, self.root / "no.wav")
        with self.assertRaisesRegex(worker.ProtocolError, "identity changed"):
            self.session.render({**self.request, "modelRevision": "wrong"}, self.path, self.root / "no.wav")

    def test_banglabox_retains_its_own_boundary_policy(self):
        import numpy as np
        bangla = worker.Session(self.root, "banglabox-local")
        request = {**self.request, "provider": bangla.provider, "modelRevision": bangla.spec["revision"]}
        engine = Mock()
        engine.generate.return_value = (np.full(2400, .1, dtype=np.float32), 24000)
        with patch.object(worker, "unprotect", return_value=self.ref), \
             patch.object(worker, "verify", return_value=({"device": "cpu"}, {})), \
             patch.object(engines, "load", return_value=engine):
            result = bangla.render(request, self.path, self.root / "quiet.wav")
        self.assertEqual(result["generationPolicy"], "banglabox-reference-audio-v2")

    def test_warm_synthesis_contract_and_reference_revalidation(self):
        import numpy as np
        import soundfile as sf
        stub = Mock()
        stub.generate.return_value = (np.ones(2400, dtype=np.float32) * .1, 24000)
        first, second = self.root / "a.wav", self.root / "b.wav"
        with patch.object(worker, "unprotect", return_value=self.ref), \
             patch.object(worker, "verify", return_value=({"device": "cpu"}, {})), \
             patch.object(engines, "load", return_value=stub) as load:
            cold = self.session.render(self.request, self.path, first)
            with patch.object(sf, "read", wraps=sf.read) as read:
                warm = self.session.render(self.request, self.path, second)
                # The encoded output is decoded for peak validation every time.
                # The unchanged, newly re-authorized prompt needs no PCM decode.
                self.assertEqual(read.call_count, 1)
            self.assertTrue(cold["completed"])
            self.assertFalse(cold["reusedModel"])
            self.assertFalse(cold["reusedPrompt"])
            self.assertTrue(warm["reusedModel"] and warm["reusedPrompt"])
            self.assertEqual(warm["generationPolicy"], "indicf5-reference-text-v1")
            self.assertEqual(warm["language"], "Bengali")
            self.assertEqual(sf.info(first).subtype, "PCM_24")
            self.assertEqual(sf.info(second).samplerate, 24000)
            stub.condition.assert_called_once()
            load.assert_called_once()
            self.ref["scope"] = "changed"
            with self.assertRaisesRegex(worker.ProtocolError, "permission"):
                self.session.render(self.request, self.path, self.root / "c.wav")
            self.ref["scope"] = self.expected["scope"]
            original = self.ref["audio"]
            self.ref["audio"] = "AAAA"
            with self.assertRaisesRegex(worker.ProtocolError, "voice reference changed"):
                self.session.render(self.request, self.path, self.root / "tampered.wav")
            self.ref["audio"] = original
            stub.generate.return_value = (np.array([np.nan]), 24000)
            with self.assertRaisesRegex(worker.ProtocolError, "invalid audio"):
                self.session.render(self.request, self.path, self.root / "bad.wav")
            self.assertFalse((self.root / "bad.wav").exists())

    def test_english_hindi_frame_budget_has_script_and_short_phrase_guards(self):
        words = "Gleason also performed in other media. He made the opening day roster. "
        line = "आज शाम छह बजे हम स्टूडियो में मिलेंगे।"
        divisor = engines.hindi_duration_divisor
        self.assertEqual(divisor(words, 5.32, [line]), 1.85)
        self.assertEqual(divisor(words * 3, 5.32, [line]), 1)
        self.assertEqual(divisor("OK. ", 5.32, [line]), 1)
        self.assertEqual(divisor("हम अभी यहाँ हैं। ", 5.32, [line]), 1)
        for unsupported in ("हाँ।", "आज Studio में आएँ।", "शाम 5 बजे हम मिलेंगे।", "শুভ সকাল।", "आज ५ बजे हम मिलेंगे।"):
            self.assertEqual(divisor(words, 5.32, [line, unsupported]), 1, unsupported)
        reduced = divisor(words, 4, [line])
        self.assertGreater(reduced, 1)
        self.assertLess(reduced, 1.85)
        self.assertAlmostEqual(4 * len(line.encode()) / (len(words) + 1) / reduced, .10 * len(line))
        short = "क्या हम तैयार हैं?"
        self.assertAlmostEqual(5.32 * len(short.encode()) / (len(words) + 1)
                               / divisor(words, 5.32, [short]), 2.1)

    def test_hindi_duration_policy_is_scoped_per_request_even_on_a_warm_prompt(self):
        import numpy as np
        words = "Gleason also performed in other media. He made the opening day roster."
        self.expected["transcript"].update(language="en", sha256=hashlib.sha256(words.encode()).hexdigest())
        self.ref["transcript"] = {**self.expected["transcript"], "text": words}
        engine = engines.IndicF5.__new__(engines.IndicF5)
        engine.model = engine.vocoder = None
        engine.device = "cpu"
        engine.infer = Mock(return_value=(np.full(2400, .1), 24000, None))
        with patch.object(worker, "unprotect", return_value=self.ref), \
             patch.object(worker, "verify", return_value=({"device": "cpu"}, {})), \
             patch.object(engines, "load", return_value=engine):
            for i, (language, text, adjusted) in enumerate([
                ("Hindi", "आज शाम छह बजे हम स्टूडियो में मिलेंगे।", True),
                ("Hindi", "हाँ।", False),
                ("Bengali", "আজ বিকেলে আমরা দেখা করব।", False),
            ]):
                result = self.session.render({**self.request, "language": language, "text": text},
                                             self.path, self.root / f"take-{i}.wav")
                self.assertEqual(result["reusedPrompt"], i > 0)
                self.assertEqual(engine.infer.call_args.kwargs["speed"] > 1, adjusted)
                self.assertEqual(result["generationPolicy"], "indicf5-reference-text-hi-v2" if adjusted
                                 else "indicf5-reference-text-v1")
            quiet = np.full(2400, .00006)
            quiet[0] = .00091
            engine.infer.return_value = quiet, 24000, None
            with self.assertRaisesRegex(worker.ProtocolError, "nearly silent"):
                self.session.render({**self.request, "language": "Hindi", "text": "हाँ।"},
                                    self.path, self.root / "quiet.wav")
            self.assertFalse((self.root / "quiet.wav").exists())

    def test_native_script_chunking_and_public_error_redaction(self):
        self.assertEqual(engines.phrasing("এক। দুই!", 16), ["এক।", "দুই!"])
        self.assertEqual(engines.phrasing("यह ठीक है।", 80), ["यह ठीक है।"])
        with self.assertRaisesRegex(worker.ProtocolError, "word exceeds"):
            engines.phrasing("কথা", 2)
        self.assertNotIn("PRIVATE WORDS", worker.worker_error(RuntimeError("PRIVATE WORDS")))

    def test_all_warm_workers_stop_before_next_cue_on_system_memory_pressure(self):
        for provider in ("indicf5-local", "banglabox-local", "qwen3-local"):
            with self.subTest(provider=provider):
                project = self.root / provider
                ids = [digit * 32 for digit in "123"]
                for key in ids:
                    folder = project / key
                    folder.mkdir(parents=True)
                    payload = {"projectId": project.name, "requestId": key, "provider": provider, "clone": self.expected}
                    (folder / "clone-input.json").write_text(json.dumps(payload))
                # Qwen on POSIX receives a length-prefixed private record after
                # each ID. The mocked generator needs only a valid JSON object.
                record = b"2\n{}" if provider == "qwen3-local" and sys.platform != "win32" else b""
                if provider != "qwen3-local" and sys.platform != "win32":
                    payload = json.dumps({"reference": self.ref, "receipt": "a" * 64}).encode()
                    record = str(len(payload)).encode() + b"\n" + payload
                stdin = SimpleNamespace(buffer=io.BytesIO(b"".join(key.encode("ascii") + b"\n" + record for key in ids)))
                def rendered(path):
                    path.write_bytes(b"completed fixture")
                    return {"success": True}
                session = Mock(root=self.root)
                session.render.side_effect = lambda req, ref, out: rendered(out)
                with patch.object(sys, "stdin", stdin), patch.object(voice_clone, "windows_low_memory", return_value=True) as low, \
                     patch.object(voice_clone, "generate", side_effect=lambda root, req, out, ref, session: rendered(out)):
                    status = voice_clone.serve_batch(self.root, project) if provider == "qwen3-local" else worker.serve(session, project)
                self.assertEqual(status, 1)
                low.assert_called_once()
                self.assertEqual((project / ids[0] / "clone-output.wav").read_bytes(), b"completed fixture")
                self.assertTrue(json.loads((project / ids[0] / "clone-result.json").read_bytes())["success"])
                refused = json.loads((project / ids[1] / "clone-result.json").read_bytes())
                self.assertEqual((refused["success"], refused["requestId"]), (False, ids[1]))
                self.assertIn("low available memory", refused["error"])
                self.assertFalse((project / ids[1] / "clone-output.wav").exists())
                self.assertFalse((project / ids[2] / "clone-result.json").exists())

    @unittest.skipUnless(sys.platform == "win32", "Windows memory notification API")
    def test_memory_notification_queries_real_api_and_closes_even_on_query_failure(self):
        import ctypes
        from ctypes import wintypes
        self.assertIsInstance(voice_clone.windows_low_memory(), bool)
        kernel = Mock()
        kernel.CreateMemoryResourceNotification.return_value = 17
        def signaled(handle, state):
            ctypes.cast(state, ctypes.POINTER(wintypes.BOOL)).contents.value = 1
            return True
        with patch.object(ctypes, "WinDLL", return_value=kernel):
            kernel.QueryMemoryResourceNotification.side_effect = signaled
            self.assertTrue(voice_clone.windows_low_memory())
            kernel.QueryMemoryResourceNotification.side_effect = None
            kernel.QueryMemoryResourceNotification.return_value = False
            self.assertFalse(voice_clone.windows_low_memory())
            kernel.CreateMemoryResourceNotification.return_value = None
            self.assertFalse(voice_clone.windows_low_memory())
            self.assertEqual(kernel.CloseHandle.call_count, 2)
            kernel.CloseHandle.assert_called_with(17)

    def test_indicf5_eager_state_and_in_memory_inference_abi(self):
        import numpy as np
        import torch
        from safetensors.torch import save_file
        network, vocoder = torch.nn.Linear(2, 1), torch.nn.Linear(2, 1)
        states = {"ema_model._orig_mod.weight": torch.tensor([[2., 3.]]), "ema_model._orig_mod.bias": torch.zeros(1)}
        save_file(states, self.root / "model.safetensors")
        call = Mock(return_value=(np.ones(200, dtype="float32"), 24000, None))
        fake_utils = SimpleNamespace(load_vocoder=Mock(return_value=vocoder), infer_batch_process=call)
        vocab = {" ": 0, "a": 1}
        model = SimpleNamespace(DiT=Mock(), CFM=Mock(return_value=network))
        tokenizer = Mock(return_value=(vocab, len(vocab)))
        empty = Mock(return_value=nullcontext())
        modules = {"accelerate": SimpleNamespace(init_empty_weights=empty),
                   "f5_tts.model": model, "f5_tts.model.utils": SimpleNamespace(get_tokenizer=tokenizer),
                   "f5_tts.infer.utils_infer": fake_utils}
        with patch.dict(sys.modules, modules), patch.object(sys, "path", sys.path.copy()):
            engine = engines.IndicF5(self.root, "cpu")
            empty.assert_called_once_with(include_buffers=False)
            tokenizer.assert_called_once_with(str(self.root / "checkpoints/vocab.txt"), "custom")
            self.assertEqual(model.DiT.call_args.kwargs["text_num_embeds"], len(vocab))
            self.assertEqual(model.CFM.call_args.kwargs["vocab_char_map"], vocab)
            self.assertEqual(network.weight.tolist(), [[2., 3.]])
            engine.condition(b"", np.ones(4 * 24000, dtype="float32"), 24000, "मैं यहाँ हूँ।")
            wav, rate = engine.generate("नमस्ते। फिर मिलेंगे!")
            self.assertEqual((len(wav), rate), (200, 24000))
            args = call.call_args.args
            self.assertEqual(args[0][0].shape, (1, 4 * 24000))
            self.assertEqual(args[2], ["नमस्ते।", "फिर मिलेंगे!"])
            self.assertEqual(args[3:], (network, vocoder))
            del states["ema_model._orig_mod.bias"]
            incomplete = self.root / "incomplete"
            incomplete.mkdir()
            save_file(states, incomplete / "model.safetensors")
            with self.assertRaisesRegex(worker.ProtocolError, "weights do not match"):
                engines.IndicF5(incomplete, "cpu")

    def test_indicf5_embeddings_are_per_text_length_branch_and_request(self):
        encode, positions = Mock(side_effect=lambda *a, **kw: object()), Mock(side_effect=lambda n: object())
        transformer = SimpleNamespace(text_embed=SimpleNamespace(forward=encode),
                                      rotary_embed=SimpleNamespace(forward_from_seq_len=positions))
        first, second = object(), object()
        with self.assertRaisesRegex(ValueError, "cancel"), engines._indicf5_embeddings(transformer):
            emb = transformer.text_embed.forward
            pos = transformer.rotary_embed.forward_from_seq_len
            conditioned = emb(first, 128)
            unconditioned = emb(first, 128, drop_text=True)
            self.assertIsNot(conditioned, unconditioned)
            for _ in range(31):
                self.assertIs(emb(first, 128), conditioned)
                self.assertIs(emb(first, 128, drop_text=True), unconditioned)
            self.assertEqual(encode.call_count, 2)
            self.assertIsNot(emb(first, 256), conditioned)
            self.assertIsNot(emb(first, 128), conditioned)
            self.assertIsNot(emb(second, 128), conditioned)
            self.assertEqual(encode.call_count, 5)
            self.assertIs(pos(128), pos(128))
            self.assertIsNot(pos(128), pos(256))
            self.assertEqual(positions.call_count, 2)
            raise ValueError("cancel")
        self.assertIs(transformer.text_embed.forward, encode)
        self.assertIs(transformer.rotary_embed.forward_from_seq_len, positions)
        with engines._indicf5_embeddings(transformer):
            self.assertIsNot(transformer.text_embed.forward(first, 128), conditioned)

    def test_banglabox_alignment_hooks_retire_between_segments_and_after_failure(self):
        import torch

        calls = []
        layer = torch.nn.Identity()
        transformer = SimpleNamespace(layers=[SimpleNamespace(self_attn=layer)])

        class Analyzer:
            def _add_attention_spy(self, transformer, buffer_idx, layer_idx, head_idx):
                transformer.layers[layer_idx].self_attn.register_forward_hook(
                    lambda *args: calls.append("alignment"))

        original = Analyzer._add_attention_spy
        existing = layer.register_forward_hook(lambda *args: calls.append("existing"))
        self.addCleanup(existing.remove)
        for fails in (False, True, False):
            calls.clear()
            try:
                with engines._banglabox_alignment_hooks(Analyzer):
                    Analyzer()._add_attention_spy(transformer, 0, 0, 0)
                    layer(torch.tensor([1]))
                    self.assertEqual(calls, ["existing", "alignment"])
                    if fails:
                        raise RuntimeError("inference failed")
            except RuntimeError as error:
                self.assertTrue(fails)
                self.assertEqual(str(error), "inference failed")
            self.assertIs(Analyzer._add_attention_spy, original)
            calls.clear()
            layer(torch.tensor([1]))
            self.assertEqual(calls, ["existing"])

    def test_banglabox_preserves_whispered_start_and_ending_around_loud_middle(self):
        import numpy as np
        # The former absolute onset / tail gates would miss the quiet syllables.
        phrase = np.concatenate([np.full(7200, .004), np.full(4800, .12), np.full(9600, -.002)]).astype("float32")
        raw = np.pad(phrase, 4800)
        original = raw.copy()
        result = engines._banglabox_phrase(raw, 24000)
        # Outside the 80/50 ms pause, retain 30/60 ms of the surrounding silence.
        self.assertEqual(len(result), len(phrase) + 1920 + 720 + 1440 + 1200)
        np.testing.assert_array_equal(result[2640:-2640], phrase)
        self.assertFalse(result[:2640].any())
        self.assertFalse(result[-2640:].any())
        np.testing.assert_array_equal(raw, original)

    def test_banglabox_relative_gate_keeps_low_level_audio_and_short_ramps(self):
        import numpy as np
        raw = np.full(4800, .00004, dtype="float32")
        raw[2000:3000] = .003
        body = engines._banglabox_phrase(raw, 24000)[1920:-1200]
        self.assertEqual(len(body), len(raw))
        np.testing.assert_array_equal(body[96:-96], raw[96:-96])
        self.assertEqual((body[0], body[-1]), (0, 0))
        self.assertTrue(np.all(np.diff(body[:96]) >= 0))
        self.assertTrue(np.all(np.diff(body[-96:]) <= 0))
        short = engines._banglabox_phrase(np.ones(5, dtype="float32"), 24000)
        np.testing.assert_array_equal(short[1920:-1200], [0, 1, 1, 1, 0])

    def test_banglabox_rejects_invalid_phrases_before_joining(self):
        import numpy as np
        for raw in (np.empty(0), np.zeros(240), np.ones(3), np.ones((2, 50)), np.ones(20, dtype="int16"),
                    np.array([np.nan, .2, .1, .2]), np.array([.1, .2, .1, np.inf]), np.ones(60 * 24000 + 1)):
            with self.subTest(shape=raw.shape), self.assertRaises(worker.ProtocolError):
                engines._banglabox_phrase(raw, 24000)
        with self.assertRaises(worker.ProtocolError):
            engines._banglabox_phrase(np.ones(240), 48000)

    def test_banglabox_budget_includes_spacing_between_phrases(self):
        import numpy as np
        engine = engines.BanglaBox.__new__(engines.BanglaBox)
        engine.model = Mock(sr=24000)
        limit = 30 * 24000 - 3120
        engine.model.tts.return_value = (np.full(limit, .12, dtype="float32"), 24000)
        self.assertEqual(len(engine.generate("এক। দুই।")[0]), 60 * 24000)
        engine.model.tts.return_value = (np.full(limit + 1, .12, dtype="float32"), 24000)
        with self.assertRaisesRegex(worker.ProtocolError, "60-second"):
            engine.generate("এক। দুই।")

    def test_banglabox_eos_and_waveform_reference_abi(self):
        import numpy as np
        import torch
        speech_tokens = torch.tensor([[2, 7]])
        t3 = SimpleNamespace(hp=SimpleNamespace(stop_speech_token=7), inference=lambda: speech_tokens)
        model = Mock(sr=24000, m=SimpleNamespace(t3=t3, prepare_conditionals=Mock()))
        def generate(text, ref_wav, trim, best_of):
            self.assertIsNone(ref_wav)
            self.assertFalse(trim)
            self.assertEqual(best_of, 1)
            t3.inference()
            return np.ones(240, dtype="float32"), 24000
        model.tts.side_effect = generate
        fake = SimpleNamespace(BanglaTTS=Mock(return_value=model), _stage2_norm=lambda t: t)
        alignment_module = "src.chatterbox_.models.t3.inference.alignment_stream_analyzer"
        alignment = SimpleNamespace(AlignmentStreamAnalyzer=Mock(_add_attention_spy=Mock()))
        with patch.dict(sys.modules, {"infer": fake, alignment_module: alignment}), patch.object(sys, "path", sys.path.copy()):
            engine = engines.BanglaBox(self.root, "cpu")
            engine.condition(b"fixture", None, None, None)
            self.assertEqual(model.m.prepare_conditionals.call_args.args[0].getvalue(), b"fixture")
            wav, rate = engine.generate("এক। দুই!")
            self.assertEqual((len(wav), rate), (2 * (240 + 1920 + 1200), 24000))
            speech_tokens[0, -1] = 4
            with self.assertRaisesRegex(worker.ProtocolError, "did not finish"):
                engine.generate("শেষ।")


if __name__ == "__main__":
    unittest.main()

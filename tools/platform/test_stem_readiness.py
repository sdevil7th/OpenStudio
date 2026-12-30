"""No downloads, user media, model loading or real account permissions."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import separate as s
from test_separate import fixture


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Readiness(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.tools = self.root / "tools"
        self.here = self.tools / "platform"
        self.here.mkdir(parents=True)
        self.support = self.root / "application-data"
        self.bs = self.support / "models"
        self.pack = self.support / "HubModels/deformer-v1"
        self.bs.mkdir(parents=True)
        self.pack.mkdir(parents=True)
        for name, value in (("HERE", self.here), ("data_root", lambda: self.support)):
            mocker = patch.object(s, name, value)
            self.addCleanup(mocker.stop)
            mocker.start()

    def check(self, model, *options):
        return s.parse(["--check", "--scratch-dir", str(self.root), "--model", model,
                        "--runtime-python", sys.executable, *options])

    def bs_files(self):
        checkpoint = self.bs / "BS-Roformer-SW.ckpt"
        checkpoint.write_bytes(b"synthetic bytes")
        (self.tools/"stem_acceleration.py").write_text(f"CHECKPOINT_SHA256={sha(checkpoint.read_bytes())!r}")
        config = self.root/"resources/models"
        config.mkdir(parents=True)
        for name in ("BS-Roformer-SW.yaml", "download_checks.json"):
            (config / name).write_text("{}")
        return checkpoint

    def adapter(self, name):
        checkpoint = self.pack / (name.replace("-", "_") + ".pt")
        checkpoint.write_bytes(b"synthetic")
        package = self.pack / "deformer"
        package.mkdir(exist_ok=True)
        code = package / "inference.py"
        code.write_bytes(b"raise AssertionError('must not import inference code')")
        hashes = {checkpoint.name: (checkpoint.stat().st_size, sha(checkpoint.read_bytes()))}
        adapter = self.tools / "deformer_adapter.py"
        adapter.write_text("raise AssertionError('must not execute adapter')\n"
                           f"CHECKPOINTS={hashes!r}\n_CODE={{'inference.py':{sha(code.read_bytes())!r}}}")
        (self.here/"worker.py").write_text(f"ADAPTER_SHA256={sha(adapter.read_bytes())!r}")
        return adapter, code, checkpoint

    def test_inspection_never_accepts_rights_or_media(self):
        for flag in ("--input", "--output", "--model-rights", "--noncommercial", "--seconds"):
            with self.subTest(flag=flag), self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                self.check(s.BS, flag, *([] if flag in ("--model-rights", "--noncommercial") else ["0"]))
        for options in ([], ["--seconds", "20"], ["--json"], ["--verify-runtime"], ["--scratch-dir", str(self.root)]):
            base = [] if not options else ["--input", "x", "--output", "y.osstems"]
            with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                s.parse(["--model", s.BS, *base, *options])

    def test_diagnostics_return_multiple_blockers_without_paths_or_audio(self):
        args = self.check(s.BS, "--json", "--seconds", "30")
        stdout = io.StringIO()
        with patch.object(s, "read_request", side_effect=AssertionError), \
                patch.object(s, "runtime_problems", return_value=["Missing runtime"]), \
                patch.object(s.shutil, "which", return_value=None), \
                patch.object(s.shutil, "disk_usage") as usage, redirect_stdout(stdout):
            usage.return_value.free = 1
            self.assertEqual(s.print_readiness(args), 1)
        self.assertNotIn(str(self.root), stdout.getvalue())
        self.assertNotIn(sys.executable, stdout.getvalue())
        report = json.loads(stdout.getvalue())
        self.assertEqual(report["scratchBytes"], s.scratch_bytes(s.BS, 30*s.RATE))
        self.assertFalse(report["checksPassed"])
        self.assertFalse(report["inferenceRun"])
        self.assertEqual({item["component"] for item in report["blockers"]},
                         {"checkpoint", "configuration", "runtime", "storage", "ffmpeg", "ffprobe"})

    def test_known_bs_bytes_and_runtime_before_a_job(self):
        checkpoint = self.bs_files()
        args = self.check(s.BS)
        with patch.object(s.shutil, "which", return_value="fixture"), \
                patch.object(s.shutil, "disk_usage") as usage, patch.object(s.subprocess, "run") as child:
            usage.return_value.free = 5*1024**3
            child.return_value.stdout = b'{"torch":"1","numpy":"1","soundfile":"1","audio-separator":"0.41.1"}'
            result = s.readiness(args)
            self.assertEqual(result["blockers"], [])
            self.assertTrue(result["checksPassed"])
            self.assertFalse(result["inferenceRun"])
            self.assertEqual(result["scratchBytes"], s.scratch_bytes(s.BS, s.MAX_FRAMES)+checkpoint.stat().st_size)
            checkpoint.write_bytes(b"different bytes")
            self.assertEqual(s.readiness(args)["blockers"][0]["component"], "checkpoint")

    def test_desktop_pack_selection_explicit_override_and_legacy_folder(self):
        args = self.check("deformer-m")
        self.assertEqual(s.installation(args)[0].parent, self.pack)
        (self.bs/"deformer_m.pt").write_bytes(b"legacy")
        self.assertEqual(s.installation(args)[0].parent, self.bs)
        (self.pack/"deformer_m.pt").write_bytes(b"desktop")
        self.assertEqual(s.installation(args)[0].parent, self.pack)
        args.models_dir = self.bs
        self.assertEqual(s.installation(args)[0].parent, self.bs)

    def test_explicit_interpreter_skips_unreadable_desktop_marker(self):
        (self.support / "stem-runtime-active.txt").write_bytes(bytes([255]))
        with patch.object(s, "active_python", side_effect=AssertionError):
            self.assertEqual(s.installation(self.check(s.BS))[1], Path(sys.executable))
        args = self.check(s.BS)
        args.runtime_python = None
        with patch.object(s.shutil, "which", return_value=None):
            report = s.readiness(args)
            self.assertIn("installation", [error["component"] for error in report["blockers"]])

    def test_auto_adapter_requires_exact_verified_bytes_and_honors_overrides(self):
        adapter, _, _ = self.adapter("deformer-s")
        with patch.object(s.sys, "platform", "darwin"), patch.object(s.Path, "home", return_value=self.root):
            app = self.root/"Applications/OpenStudio.app/Contents/Resources/scripts/deformer_adapter.py"
            app.parent.mkdir(parents=True)
            app.write_bytes(adapter.read_bytes())
            self.assertEqual(self.check("deformer-s").deformer_adapter, adapter)
            adapter.write_bytes(b"raise RuntimeError('unverified')")
            self.assertEqual(self.check("deformer-s").deformer_adapter, app)
            self.assertEqual(self.check("deformer-s", "--deformer-adapter", str(adapter)).deformer_adapter, adapter)
            app.write_bytes(b"raise RuntimeError('unverified')")
            self.assertIsNone(self.check("deformer-s").deformer_adapter)
            self.assertIsNone(self.check(s.BS).deformer_adapter)

    def test_altered_checkpoint_stops_before_any_staging_or_conversion(self):
        checkpoint = self.bs_files()
        checkpoint.write_bytes(b"different")
        source, target = self.root/"example.wav", self.root/"return.osstems"
        fixture(source)
        args = s.parse(["--input", str(source), "--output", str(target), "--model", s.BS,
                        "--runtime-python", sys.executable, "--model-rights"])
        with patch.object(s, "runtime_problems", return_value=[]), \
                patch.object(s.shutil, "which", return_value="fixture"), \
                patch.object(s.tempfile, "TemporaryDirectory", side_effect=AssertionError):
            with self.assertRaisesRegex(ValueError, "differs from the desktop model"):
                s.run(args)
        self.assertFalse(target.exists())

    def test_deformer_checks_pins_without_executing_adapter_or_source(self):
        for model in ("deformer-m", "deformer-s"):
            adapter, source, checkpoint = self.adapter(model)
            args = self.check(model, "--deformer-adapter", str(adapter))
            errors = []
            def verify():
                errors.clear()
                s.check_installation(args, checkpoint, lambda name, message: errors.append(name))
                return errors
            self.assertEqual(verify(), [])
            checkpoint.write_bytes(b"different")
            self.assertEqual(verify(), ["checkpoint"])
            source.write_bytes(b"different")
            self.assertEqual(verify(), ["checkpoint", "source"])
            adapter.write_bytes(b"raise AssertionError('must not run')")
            self.assertEqual(verify(), ["adapter"])

    def test_isolated_probe_ignores_credentials_and_rejects_malformed_or_slow_runtime(self):
        with patch.dict(os.environ, {"HF_TOKEN": "test-value", "AWS_ACCESS_KEY_ID": "test-value",
                                     "PYTHONPATH": "fixture", "FFREPORT": "file=unexpected"}), \
                patch.object(s.subprocess, "run") as child:
            child.return_value.stdout = b'{"torch":"1","numpy":"1","soundfile":"1","audio-separator":"0.41.0"}'
            self.assertIn("0.41.1", str(s.runtime_problems(Path(sys.executable), s.BS)))
            self.assertEqual(child.call_args.args[0][1:4], ["-I", "-B", "-c"])
            env = child.call_args.kwargs["env"]
            self.assertEqual(env["HF_HUB_OFFLINE"], "1")
            for key in ("HF_TOKEN", "AWS_ACCESS_KEY_ID", "PYTHONPATH", "FFREPORT"):
                self.assertNotIn(key, env)
            child.return_value.stdout = b"unrelated output"
            self.assertIn("Unable", str(s.runtime_problems(Path(sys.executable), s.BS)))
            child.side_effect = subprocess.TimeoutExpired(["test"], 15)
            self.assertIn("Unable", str(s.runtime_problems(Path(sys.executable), s.BS)))

    def test_check_all_keeps_independent_installs_and_omits_paths(self):
        self.bs_files()
        adapter, _, _ = self.adapter("deformer-s")
        args = s.parse(["--check-all", "--scratch-dir", str(self.root), "--seconds", "12",
                        "--deformer-adapter", str(adapter), "--json"])
        self.assertTrue(args.check)
        stdout = io.StringIO()
        with patch.object(s, "read_request", side_effect=AssertionError), \
                patch.object(s, "active_python", return_value=self.root / "bs-python"), \
                patch.object(s, "runtime_problems", return_value=[]) as inspect, \
                patch.object(s.shutil, "which", return_value="fixture"), \
                patch.object(s.subprocess, "run"), redirect_stdout(stdout):
            self.assertEqual(s.print_readiness(args), 1)
        self.assertNotIn(str(self.root), stdout.getvalue())
        report = json.loads(stdout.getvalue())
        self.assertFalse(report["checksPassed"])
        self.assertFalse(report["inferenceRun"])
        bs, small, medium = report["models"]
        self.assertTrue(bs["checksPassed"])
        self.assertTrue(small["checksPassed"])
        self.assertFalse(medium["checksPassed"])
        self.assertEqual(small["rights"], s.NOTICE)
        self.assertEqual([row["model"] for row in report["models"]], list(s.MODELS))
        self.assertTrue(all(row["seconds"] == 12 and not row["inferenceRun"] for row in report["models"]))
        self.assertEqual(inspect.call_args_list[0].args[0], self.root / "bs-python")
        self.assertIn(self.pack, inspect.call_args_list[1].args[0].parents)
        self.assertIsNone(args.model)

    def test_trusted_runtime_root_selects_model_specific_interpreters(self):
        root = self.root/"runtimes"
        for model in s.MODELS:
            args = s.parse(["--check", "--model", model, "--runtime-root", str(root)])
            _, python = s.installation(args)
            self.assertEqual(python.parents[1], root/("bs" if model==s.BS else "deformer"))
        for flags in (["--runtime-root",str(root),"--runtime-python",sys.executable],["--individual"]):
            with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                s.parse(["--check","--model",s.BS,*flags])

    def test_check_all_never_takes_a_job_or_selects_a_model(self):
        for flags in (["--input", "song.wav"], ["--output", "out.osstems"], ["--model", s.BS],
                      ["--model-rights"], ["--noncommercial"], ["--seconds", "181"]):
            with self.subTest(flags=flags), self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                s.parse(["--check-all", *flags])
        args = s.parse(["--check-all"])
        stdout = io.StringIO()
        with patch.object(s, "readiness", side_effect=lambda a: {
                "model": a.model, "checksPassed": True, "blockers": [], "rights": "test", "scratchBytes": 1
                }), redirect_stdout(stdout):
            self.assertEqual(s.print_readiness(args), 0)
        for model in s.MODELS:
            self.assertIn(model, stdout.getvalue())
        self.assertEqual(stdout.getvalue().count("No audio processed"), 1)

    def test_verify_is_opt_in_and_requires_a_complete_installation(self):
        checkpoint = self.bs_files()
        with patch.object(s, "runtime_problems", return_value=[]), \
                patch.object(s.shutil, "which", return_value="fixture"), patch.object(s.subprocess, "run"), \
                patch.object(s, "verify_runtime", return_value=None) as verify:
            self.assertFalse(s.readiness(self.check(s.BS))["runtimeVerified"])
            verify.assert_not_called()
            args = self.check(s.BS, "--verify-runtime")
            result = s.readiness(args)
            self.assertTrue(result["runtimeVerified"])
            self.assertFalse(result["inferenceRun"])
            verify.assert_called_once_with(Path(sys.executable), s.BS, self.root)
            verify.return_value = ("runtime", "broken import")
            self.assertEqual(s.readiness(args)["blockers"], [{"component": "runtime", "message": "broken import"}])
            checkpoint.unlink()
            verify.reset_mock()
            self.assertFalse(s.readiness(args)["runtimeVerified"])
            verify.assert_not_called()

    def test_native_check_uses_private_scratch_and_demands_completed_probe(self):
        def child(command, **kw):
            self.assertEqual(command[1:4], ["-I", "-B", "-c"])
            self.assertEqual(command[5:], [s.BS])
            self.assertEqual(kw["cwd"].parent, self.root)
            self.assertEqual(kw["env"]["HF_HUB_OFFLINE"], "1")
            self.assertNotIn("HF_TOKEN", kw["env"])
            for name in ("TMPDIR", "HOME", "TORCH_HOME", "HF_HOME", "NUMBA_CACHE_DIR"):
                self.assertEqual(kw["env"][name], str(kw["cwd"]))
            self.assertTrue((kw["cwd"]/"source").samefile(kw["cwd"]/"link"))
            (kw["cwd"]/"imports-ready").touch()
        with patch.dict(os.environ, {"HF_TOKEN": "fixture"}), patch.object(s.subprocess, "run") as run:
            run.side_effect = child
            self.assertIsNone(s.verify_runtime(Path(sys.executable), s.BS, self.root))
            run.side_effect = None
            self.assertIn("did not complete", s.verify_runtime(Path(sys.executable), s.BS, self.root)[1])
            run.side_effect = subprocess.TimeoutExpired(["private"], 45)
            self.assertIn("45 seconds", s.verify_runtime(Path(sys.executable), s.BS, self.root)[1])
            with patch.object(s.os, "link", side_effect=PermissionError):
                self.assertEqual(s.verify_runtime(Path(sys.executable), s.BS, self.root)[0], "storage")
        self.assertFalse(list(self.root.glob(".studio-check-*")))

    def test_real_isolated_child_exit_and_private_failure_messages(self):
        # Exercise the actual subprocess boundary without installing native libraries.
        compile(s.NATIVE_PROBE, "<runtime>", "exec")
        child = 'from pathlib import Path; Path("pcm-ready").touch(); raise ImportError("private detail")'
        with patch.object(s, "NATIVE_PROBE", child):
            for model in s.MODELS:
                component, message = s.verify_runtime(Path(sys.executable), model, self.root)
                self.assertEqual(component, "runtime")
                self.assertIn("audio-separator" if model == s.BS else "torchaudio", message)
                self.assertNotIn("private", message)
        with patch.object(s, "NATIVE_PROBE", 'from pathlib import Path; Path("imports-ready").touch()'):
            self.assertIsNone(s.verify_runtime(Path(sys.executable), s.BS, self.root))
        self.assertFalse(list(self.root.glob(".studio-check-*")))

    def test_failed_native_check_prevents_audio_copy(self):
        self.bs_files()
        source, target = self.root/"example.wav", self.root/"return.osstems"
        fixture(source)
        args = s.parse(["--input", str(source), "--output", str(target), "--model", s.BS,
                        "--runtime-python", sys.executable, "--model-rights"])
        with patch.object(s, "runtime_problems", return_value=[]), \
                patch.object(s.shutil, "which", return_value="fixture"), \
                patch.object(s, "verify_runtime", return_value=("runtime", "broken library")), \
                patch.object(s.tempfile, "TemporaryDirectory", side_effect=AssertionError):
            with self.assertRaisesRegex(ValueError, "broken library"):
                s.run(args)
        self.assertFalse(target.exists())

    def test_missing_runtime_stops_before_resampling_and_publication(self):
        self.bs_files()
        source, target = self.root/"example.wav", self.root/"return.osstems"
        fixture(source)
        args = s.parse(["--input", str(source), "--output", str(target), "--model", s.BS,
                        "--runtime-python", sys.executable, "--model-rights"])
        with patch.object(s, "runtime_problems", return_value=["Missing local runtime"]), \
                patch.object(s.shutil, "which", return_value="fixture"), \
                patch.object(s, "convert_request", side_effect=AssertionError), \
                patch.object(s, "publish", side_effect=AssertionError):
            with self.assertRaisesRegex(ValueError, "Missing local runtime"):
                s.run(args)
        self.assertFalse(target.exists())
        self.assertEqual(list(self.root.glob(".studio-stems-*")), [])


if __name__ == "__main__":
    unittest.main()

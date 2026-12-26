"""A simulated worker tests the smoke controller. Acoustic qualification uses installed packs."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import smoke_indic_speech as smoke
import indic_speech as inference


def reference_wav():
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        w.writeframes(b"\x00\x10\x00\xf0" * 16000)
    return buf.getvalue()


@unittest.skipUnless(os.name == "nt", "Voice reference vault uses Windows DPAPI")
class SmokeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.root = self.dir / "packs"
        self.out = self.dir / "out"
        self.args = SimpleNamespace(output=self.out, pack_root=self.root, espeak=None, provider=None,
                                    device="cpu", install_missing=True, timeout=4)

    def test_installer_child_uses_output_disk_and_preserves_login_location(self):
        self.out.mkdir()
        original_tmp = os.environ.get("TEMP")
        with patch.dict(os.environ, HF_HOME=str(self.dir / "existing-login")):
            with smoke.run_workspace(self.out) as work:
                code = ("import json, os, tempfile; print(json.dumps([tempfile.gettempdir(), "
                        "os.environ['HF_HUB_CACHE'], os.environ['TORCH_HOME'], os.environ['HF_HOME']]))")
                child = subprocess.check_output([sys.executable, "-I", "-c", code], text=True)
                tmp, hub, torch, login = map(Path, json.loads(child))
                self.assertEqual((tmp, hub, torch), (work / "tmp", work / "hub", work / "torch"))
                self.assertEqual(login, self.dir / "existing-login")
            self.assertEqual(os.environ.get("TEMP"), original_tmp)
            self.assertFalse(work.exists())

    def test_dpapi_fixture_is_readable_by_production_and_removed_on_error(self):
        audio = reference_wav()
        with smoke.qa_root(self.root), self.assertRaisesRegex(RuntimeError, "injected"):
            with smoke.enrolled_fixture(self.root, audio) as meta:
                path = self.root / "references" / (meta["id"] + ".voice")
                self.assertNotIn(smoke.TRANSCRIPT.encode(), path.read_bytes())
                self.assertNotIn("text", meta["transcript"])
                for provider in smoke.LANGUAGES:
                    _, (raw, _, _, transcript) = inference.authorized_reference(path, meta, provider)
                    self.assertEqual((raw, transcript), (audio, smoke.TRANSCRIPT))
                raise RuntimeError("injected")
        self.assertFalse(path.exists())

    def test_same_root_concurrency_and_nonempty_foreign_root(self):
        with smoke.qa_root(self.root):
            with self.assertRaises((ValueError, OSError)), smoke.qa_root(self.root):
                self.fail("Multiple owners of the same QA root")
        with smoke.qa_root(self.root):
            self.assertTrue(self.root.is_dir())
        foreign = self.dir / "foreign"
        foreign.mkdir()
        (foreign / "references").mkdir()
        with self.assertRaisesRegex(ValueError, "separate"), smoke.qa_root(foreign):
            self.fail("Used a foreign voice vault")
        self.assertEqual(list(foreign.iterdir()), [foreign / "references"])

    def controller(self, unavailable=None):
        def require(root, provider, device, install):
            if provider == unavailable:
                raise ValueError("Download blocked in fixture")
            root.mkdir()
            (root / "retain").touch()
            return {"device": device}

        fake = self.dir / "indic_speech.py"
        fake.write_text(r'''
import argparse, json, sys, wave
from pathlib import Path
p = argparse.ArgumentParser()
p.add_argument("--batch-project", type=Path)
p.add_argument("--provider")
p.add_argument("--root")
a = p.parse_args()
for line in sys.stdin:
    key = line.strip()
    d = a.batch_project / key
    r = json.loads((d / "clone-input.json").read_text(encoding="utf8"))
    assert r["provider"] == a.provider and "text" not in r["clone"]["transcript"]
    with wave.open(str(d / "clone-output.wav"), "wb") as w:
        w.setparams((1, 3, 24000, 0, "NONE", "not compressed"))
        w.writeframes(bytes((0,1,128,255,0,127))*1200)
    reply = dict(success=True, completed=True, provider=a.provider, requestId=key, language=r["language"],
                 modelRevision=r["modelRevision"], sampleRate=24000, frames=2400,
                 generationPolicy=("indicf5-reference-text-v1" if a.provider == "indicf5-local" else "banglabox-reference-audio-v1"))
    stage = d / "reply.tmp"
    stage.write_text(json.dumps(reply))
    stage.rename(d / "clone-result.json")
''', encoding="utf8")
        with patch.object(smoke, "require_pack", side_effect=require), \
             patch.object(smoke, "synthetic_audio", return_value=reference_wav()), \
             patch("qualify_indic_speech.environment_python", return_value=Path(sys.executable)), \
             patch("qualify_indic_speech.TOOLS", self.dir):
            report = smoke.run(self.args)
        self.assertEqual(report, json.loads((self.out / "smoke.json").read_text(encoding="utf8")))
        self.assertEqual(list((self.root / "references").iterdir()), [])
        self.assertFalse(any(p.is_dir() for p in self.out.iterdir()))
        return report

    def test_three_validated_results_with_same_bengali_script(self):
        result = self.controller()
        self.assertEqual(result["status"], "pass")
        self.assertEqual(len(list(self.out.glob("*.wav"))), 3)
        indic = result["providers"]["indicf5-local"]["takes"]
        bangla = result["providers"]["banglabox-local"]["takes"]
        self.assertEqual([i["language"] for i in indic], ["Hindi", "Bengali"])
        self.assertEqual(indic[1]["text"], bangla[0]["text"])
        self.assertEqual(result["subjectiveQuality"], "not_asserted")
        self.assertTrue((self.root / "banglabox-local" / "retain").is_file())

    def test_indic_only_does_not_install_banglabox(self):
        self.args.provider = "indicf5-local"
        result = self.controller()
        self.assertEqual(result["status"], "pass")
        self.assertEqual(list(result["providers"]), ["indicf5-local"])
        self.assertEqual([take["language"] for take in result["providers"]["indicf5-local"]["takes"]],
                         ["Hindi", "Bengali"])
        self.assertFalse((self.root / "banglabox-local").exists())

    def test_pending_candidate_is_published_only_after_offline_probe_without_download(self):
        provider = "indicf5-local"
        candidate = self.root / (provider + ".qa-pending")
        target = self.root / provider
        python = smoke.environment_python(candidate)
        python.parent.mkdir(parents=True)
        python.touch()
        with patch.object(smoke, "installed_receipt", return_value={"device": "cuda"}), \
             patch.object(smoke, "setup") as download, patch.object(smoke, "probe_installation") as probe:
            probe.side_effect = ValueError("import failed")
            with self.assertRaisesRegex(ValueError, "import failed"):
                smoke.require_pack(target, provider, "cuda", True)
            self.assertFalse(target.exists())
            self.assertTrue(candidate.is_dir())
            probe.side_effect = None
            self.assertEqual(smoke.require_pack(target, provider, "cuda", False), {"device": "cuda"})
            probe.assert_called_with(python, candidate, provider)
            self.assertTrue(target.is_dir())
            self.assertFalse(candidate.exists())
            download.assert_not_called()

    def test_interrupted_arrow_repair_resumes_without_downloading_or_reinstalling_torch(self):
        import indic_speech_install as install
        provider = "indicf5-local"
        pending = self.root / (provider + ".qa-pending")
        pending.mkdir(parents=True)
        spec = install.spec_for(provider)
        packages = {"numpy": "1.26.4", "pyarrow": "26.0.1", "torch": "2.6.0+cu124"}
        receipt = {"version": 1, "id": provider, "revision": spec["revision"], "device": "cuda",
                   "requirementsSha256": install.digest(install.MANIFEST), "runtimePackages": packages,
                   "files": [{"path": key, "size": 1, "sha256": "1" * 64} for key in spec["required"]]}
        smoke.write_json(pending / "ready.json", receipt)
        install.seal_receipt(pending)
        original_replace = Path.replace

        def interrupt_proof(path, target):
            if target == pending / "ready.proof":
                raise OSError("interrupted proof swap")
            return original_replace(path, target)

        with patch.object(smoke.subprocess, "run") as run, \
             patch.object(smoke.subprocess, "check_output", return_value=smoke.INDICF5_ARROW_VERSION):
            with self.assertRaisesRegex(ValueError, "install-missing"):
                smoke.prepare_pending(pending, provider, "cuda", False)
            run.assert_not_called()
            with patch.object(Path, "replace", interrupt_proof), self.assertRaisesRegex(OSError, "proof swap"):
                smoke.prepare_pending(pending, provider, "cuda", True)
            self.assertIn("pyarrow==" + smoke.INDICF5_ARROW_VERSION, run.call_args_list[0].args[0])
            self.assertIn("--no-deps", run.call_args_list[0].args[0])
            run.reset_mock()
            smoke.prepare_pending(pending, provider, "cuda", False)
            run.assert_not_called()
        restored = install.installed_receipt(pending, provider)
        self.assertEqual(restored["runtimePackages"], {**packages, "pyarrow": smoke.INDICF5_ARROW_VERSION})
        self.assertEqual(restored["files"], receipt["files"])
        self.assertFalse((pending / ".qa-runtime-receipt").exists())

    def test_missing_indicf5_still_renders_banglabox(self):
        result = self.controller(unavailable="indicf5-local")
        self.assertEqual(result["status"], "incomplete")
        self.assertIn("Download blocked", result["providers"]["indicf5-local"]["error"])
        self.assertEqual([p.name for p in self.out.glob("*.wav")], ["banglabox-local-bengali.wav"])

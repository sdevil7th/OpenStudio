"""Local invariants. No network, downloads, inference or substitute installer responses."""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

import hub_models as hub
import prepare_diffusers_audio as converter


class HubModelTest(unittest.TestCase):
    def test_gpu_repair_requests_cuda_wheels_even_with_matching_cpu_version(self):
        for model in ("deformer", "yue2"):
            pins = hub.torch_packages(model, "cu128")
            self.assertEqual(pins[0], "torch==2.10.0+cu128")
            self.assertEqual("torchaudio==2.10.0+cu128" in pins, model == "deformer")
            self.assertEqual(pins[-1], "https://download.pytorch.org/whl/cu128")
            with patch.object(hub.sys, "platform", "linux"), patch.object(hub.platform, "machine", return_value="x86_64"):
                self.assertEqual(hub.torch_packages(model, "cpu")[0], "torch==2.10.0+cpu")

    def _installed(self, root, model):
        data = b"verified model weights"
        assets = {"weights": ("https://huggingface.co/", hashlib.sha256(data).hexdigest(), len(data))}
        (root / "weights").write_bytes(data)
        executable = root / "llama/llama-completion" if model == "qwen4" else hub.python_exe(root)
        executable.parent.mkdir(parents=True)
        executable.write_bytes(b"previous working runtime")
        receipt = {"format": 1, "model": model, "sizes": {"weights": len(data)}}
        hub.atomic_json(root / "installed.json", receipt)
        return assets, executable

    def test_failed_or_cancelled_repairs_leave_legacy_pack_usable_offline(self):
        for model in hub.MODELS:
            with self.subTest(model=model), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                manifest, exe = self._installed(root, model)
                marker = root / "installed.json"
                before = marker.read_bytes()
                with patch.object(hub, "assets", return_value=manifest), \
                        patch.object(hub, "check_install_space"), patch.object(hub, "torch_backend", return_value="cpu"), \
                        patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network")), \
                        patch.object(hub, "setup_runtime", side_effect=[RuntimeError("pip failed"), KeyboardInterrupt()]):
                    for failure in (RuntimeError, KeyboardInterrupt):
                        with self.assertRaises(failure):
                            hub.install(root, model, lambda *a: None)
                        self.assertEqual(marker.read_bytes(), before)
                        self.assertEqual(hub.active_pack(root, json.loads(marker.read_bytes())), root)
                        self.assertEqual(exe.read_bytes(), b"previous working runtime")
                        self.assertEqual((root / "weights").read_bytes(), b"verified model weights")

    def test_repair_switches_verified_slot_only_after_success_and_preserves_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "deformer-v1"
            root.mkdir()
            manifest, legacy = self._installed(root, "deformer")
            marker = root / "installed.json"
            outputs = root.parent / "outputs"
            outputs.mkdir()
            (outputs / "old.wav").write_bytes(b"retain")
            def current():
                return hub.active_pack(root, json.loads(marker.read_bytes()))
            def provision(stage, *args):
                self.assertNotEqual(stage, current())
                self.assertTrue(hub.python_exe(current()).exists())
                self.assertFalse(hub.python_exe(stage).exists())
                hub.python_exe(stage).parent.mkdir(parents=True)
                hub.python_exe(stage).write_bytes(b"new runtime")
                return "cu128"
            verified = {"torchBackend": "cu128", "gpuVerified": True}
            with patch.object(hub, "assets", return_value=manifest), patch.object(hub, "check_install_space"), \
                    patch.object(hub, "torch_backend", return_value="cu128"), \
                    patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network")), \
                    patch.object(hub, "setup_runtime", side_effect=provision), patch.object(hub, "unpack_deformer"), \
                    patch.object(hub, "probe_runtime", return_value=verified) as probe:
                hub.install(root, "deformer", lambda *a: None)
                first = current()
                self.assertFalse(legacy.exists())
                self.assertEqual(hub.python_exe(first).read_bytes(), b"new runtime")
                self.assertTrue(json.loads(marker.read_bytes())["gpuVerified"])
                before = marker.read_bytes()
                probe.return_value = {"torchBackend": "cpu", "gpuVerified": False}
                with self.assertRaisesRegex(RuntimeError, "CUDA"):
                    hub.install(root, "deformer", lambda *a: None)
                self.assertEqual(marker.read_bytes(), before)
                probe.return_value = verified
                with patch.object(hub, "atomic_json", side_effect=OSError("full disk")), self.assertRaises(OSError):
                    hub.install(root, "deformer", lambda *a: None)
                self.assertEqual(marker.read_bytes(), before)
                self.assertTrue(hub.python_exe(first).exists())
                hub.install(root, "deformer", lambda *a: None)
                self.assertNotEqual(current(), first)
                self.assertEqual((current()/"weights").read_bytes(), b"verified model weights")
                self.assertEqual((outputs/"old.wav").read_bytes(), b"retain")
                self.assertFalse(hub.python_exe(first).exists())

    def test_interrupted_stage_does_not_reuse_a_partly_installed_venv(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest, old = self._installed(root, "yue2")
            stage = root/"pack-a"
            interrupted = hub.python_exe(stage)
            interrupted.parent.mkdir(parents=True)
            interrupted.write_bytes(b"partial")
            with patch.object(hub, "assets", return_value=manifest), patch.object(hub, "check_install_space"), \
                    patch.object(hub, "torch_backend", return_value="cpu"), \
                    patch.object(hub, "setup_runtime", side_effect=RuntimeError("stop")):
                with self.assertRaisesRegex(RuntimeError, "stop"):
                    hub.install(root, "yue2", lambda *a: None)
                self.assertFalse(interrupted.exists())
                self.assertTrue(old.exists())

    def test_receipt_cannot_choose_an_arbitrary_model_or_interpreter_location(self):
        for slot in ("", "env", "pack-a/..", "../other", "/tmp", None):
            with self.assertRaises(ValueError):
                hub.active_pack(Path("pack"), {"format": 2, "slot": slot})

    def test_repair_reserves_space_for_runtime_and_all_copies_before_copying(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest, original = self._installed(root, "yue2")
            (root / "more").write_bytes((root / "weights").read_bytes())
            manifest["more"] = manifest["weights"]
            available = 7 * hub.GIB + manifest["weights"][2]
            with patch.object(hub, "assets", return_value=manifest), patch.object(hub, "torch_backend", return_value="cpu"), \
                    patch.object(Path, "hardlink_to", side_effect=OSError("unsupported")), \
                    patch.object(hub.shutil, "disk_usage", return_value=SimpleNamespace(free=available)), \
                    patch.object(hub.shutil, "copyfile", side_effect=AssertionError("copied without space")):
                with self.assertRaisesRegex(ValueError, "free space"):
                    hub.install(root, "yue2", lambda *a: None)
                self.assertTrue(original.exists())

    def test_manifests(self):
        for model in hub.MODELS:
            manifest = hub.assets(model)
            urls = []
            for path, (url, digest, size) in manifest.items():
                self.assertRegex(digest, "^[a-f0-9]{64}$")
                self.assertGreater(size, 0)
                self.assertFalse(Path(path).is_absolute())
                self.assertNotIn("..", Path(path).parts)
                self.assertNotRegex(path, r"\.(?:mp3|wav|ogg|flac|mid|aac)$")
                if path.endswith((".pt", ".gguf", ".safetensors")):
                    self.assertRegex(url, r"^https://huggingface\.co/[^/]+/[^/]+/resolve/[0-9a-f]{40}/")
                    urls.append(url)
            self.assertEqual(len(urls), {"qwen4": 2, "deformer": 1, "yue2": 2}[model])
        self.assertRaises(ValueError, hub.assets, "../missing")

    def test_local_download_recovery_and_integrity(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "checkpoint"
            payload = b"cached data"
            path.with_name("checkpoint.part").write_bytes(payload)
            entry = ("https://huggingface.co/", hashlib.sha256(payload).hexdigest(),len(payload))
            progress = []
            with patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network")):
                hub.download(path,entry,progress.append)
                self.assertEqual(path.read_bytes(),payload)
                hub.download(path,entry,progress.append)
                self.assertEqual(progress,[len(payload),len(payload)])
                path.write_bytes(bytes(len(payload)))
                self.assertRaises(AssertionError, hub.download,path,entry,progress.append)

    def test_reject_path_escape(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.assertRaises(ValueError, hub.checked_file,root,"../data")
            self.assertRaises(ValueError, hub.checked_file,root,str(root.parent/"data"))

    def test_no_installation_on_unsupported_architecture(self):
        with patch.object(hub.platform, "machine", return_value="unsupported"), \
                patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network")):
            with self.assertRaisesRegex(ValueError, "Apple silicon"):
                hub.assets("qwen4")

    def test_amd_backend_uses_cpu_for_incompatible_or_unknown_target(self):
        with patch.object(hub.sys, "platform", "linux"), patch.object(Path, "exists", return_value=True), \
                patch.object(hub.subprocess, "run") as info:
            info.return_value.returncode = 0
            info.return_value.stdout = b"Name:                    gfx1151\n"
            self.assertEqual(hub.torch_backend(), "cpu")
            info.return_value.stdout = b"Name: gfx1100\n"
            self.assertEqual(hub.torch_backend(), "rocm7.1")
            info.side_effect = FileNotFoundError
            self.assertEqual(hub.torch_backend(), "cpu")

    def test_gfx1151_selects_separate_amd_72_builds_for_each_audio_model(self):
        with patch.object(hub.sys, "platform", "linux"), patch.object(Path, "exists", return_value=True), \
                patch.object(hub.platform, "machine", return_value="x86_64"), \
                patch.object(hub.subprocess, "run") as info:
            info.return_value.returncode = 0
            info.return_value.stdout = b"Name:  gfx1151\n"
            for minor in (11, 12, 13):
                with patch.object(hub.sys, "version_info", (3, minor)):
                    self.assertEqual(hub.torch_backend("deformer"), "rocm7.2")
                    self.assertEqual(hub.torch_backend("yue2"), "rocm7.2")
            with patch.object(hub.sys, "version_info", (3, 14)):
                self.assertEqual(hub.torch_backend("deformer"), "cpu")
                self.assertEqual(hub.torch_backend("yue2"), "cpu")
            with patch.object(hub.platform, "machine", return_value="aarch64"):
                self.assertEqual(hub.torch_backend("yue2"), "cpu")
            info.return_value.returncode = 1
            self.assertEqual(hub.torch_backend("deformer"), "cpu")
            self.assertEqual(hub.torch_backend("yue2"), "cpu")
        plan = hub.torch_packages("deformer", "rocm7.2")
        self.assertIn("https://repo.radeon.com/rocm/manylinux/rocm-rel-7.2/", plan)
        self.assertIn("torch==2.9.1+rocm7.2.0.lw.git7e1940d4", plan)
        self.assertIn("torchaudio==2.9.0+rocm7.2.0.gite3c6ee2b", plan)
        self.assertIn("triton==3.5.1+rocm7.2.0.gita272dfa8", plan)
        self.assertEqual(hub.torch_packages("yue2", "rocm7.2"), [
            "--find-links", "https://repo.radeon.com/rocm/manylinux/rocm-rel-7.2/",
            "torch==2.10.0+rocm7.2.0.lw.gitb6ee5fde", "triton==3.6.0+rocm7.2.0.gitba5c1517"])
        with patch.object(hub.sys, "platform", "win32"):
            self.assertEqual(hub.torch_packages("yue2", "cpu"),
                             ["torch==2.10.0", "--index-url", "https://download.pytorch.org/whl/cpu"])
        self.assertEqual(hub.torch_packages("deformer", "metal"),
                         ["torch==2.10.0", "torchaudio==2.10.0"])

    def test_amd_sdk_available_without_shell_path(self):
        with patch.object(hub.sys, "platform", "linux"), patch.object(Path, "exists", return_value=True), \
                patch.object(hub.platform, "machine", return_value="x86_64"), \
                patch.object(hub.sys, "version_info", (3, 12)), patch.object(hub.shutil, "which", return_value=None), \
                patch.object(hub.subprocess, "run", return_value=SimpleNamespace(
                    returncode=0, stdout=b"Name: gfx1151\n")) as info:
            self.assertEqual(hub.torch_backend("yue2"), "rocm7.2")
            self.assertEqual(info.call_args.args[0], ["/opt/rocm/bin/rocminfo"])

    def test_unloadable_rocm_libs_require_explicit_cpu_build(self):
        for model in ("deformer", "yue2"):
            with self.subTest(model=model), patch.object(hub.sys, "platform", "linux"), \
                    patch.object(hub.platform, "machine", return_value="x86_64"), \
                    patch.object(hub, "provision") as provision, \
                    patch.object(hub.subprocess, "run", side_effect=hub.subprocess.CalledProcessError(1, "import")):
                messages = []
                self.assertEqual(hub.setup_runtime(Path("pack"), model, "rocm7.2", messages.append), "cpu")
                self.assertEqual([call.args[2] for call in provision.call_args_list], ["rocm7.2", "cpu"])
                self.assertIn("Installing CPU", messages[-1])
                pins = hub.torch_packages(model, "cpu")
                self.assertIn("torch==2.10.0+cpu", pins)
                self.assertEqual("torchaudio==2.10.0+cpu" in pins, model == "deformer")

    def test_runtime_reports_actual_wheel_not_planned_backend(self):
        torch = SimpleNamespace(version=SimpleNamespace(hip="7.2.532", cuda=None),
                                backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)))
        self.assertEqual(hub.runtime_backend(torch), "rocm7.2")
        torch.version.hip = None
        self.assertEqual(hub.runtime_backend(torch), "cpu")
        torch.version.cuda = "12.8"
        self.assertEqual(hub.runtime_backend(torch), "cu128")
        torch.version.cuda = None
        torch.backends.mps.is_available = lambda: True
        self.assertEqual(hub.runtime_backend(torch), "metal")

    def test_enumeration_alone_does_not_verify_the_gpu(self):
        def fail_transfer(device):
            raise RuntimeError("device unavailable")
        torch = SimpleNamespace(version=SimpleNamespace(hip="7.2.0"), float32=None,
                                cuda=SimpleNamespace(is_available=lambda: True),
                                tensor=lambda *args, **kwargs: SimpleNamespace(to=fail_transfer))
        with self.assertRaisesRegex(RuntimeError, "device unavailable"):
            hub.verify_gpu(torch)
        torch.tensor = lambda *args, **kwargs: SimpleNamespace(to=lambda device:
            SimpleNamespace(device=SimpleNamespace(type="cpu")))
        with self.assertRaisesRegex(RuntimeError, "GPU arithmetic"):
            hub.verify_gpu(torch)

    def test_only_verified_new_gfx1151_installs_enable_automatic_gpu(self):
        with patch.object(hub.sys, "platform", "linux"), patch.object(Path, "exists", return_value=True), \
                patch.object(hub, "torch_backend", return_value="rocm7.2"):
            for receipt in ({}, {"torchBackend": "rocm7.1", "gpuVerified": True},
                            {"torchBackend": "rocm7.2", "gpuVerified": False},
                            {"torchBackend": "rocm7.2", "gpuVerified": "true"}):
                self.assertTrue(hub.automatic_cpu("deformer", receipt))
                self.assertTrue(hub.automatic_cpu("yue2", receipt))
            self.assertFalse(hub.automatic_cpu("deformer", {"torchBackend": "rocm7.2", "gpuVerified": True}))
            self.assertFalse(hub.automatic_cpu("yue2", {"torchBackend": "rocm7.2", "gpuVerified": True}))

    def test_failed_yue2_gpu_calculation_does_not_disable_the_cpu(self):
        with patch.object(hub.subprocess, "run", side_effect=[
                SimpleNamespace(stdout=b"rocm7.2\n"),
                hub.subprocess.CalledProcessError(1, "probe-gpu")]) as runner:
            details = hub.probe_runtime(Path("pack"), "yue2", "rocm7.2", lambda *args: None)
            self.assertEqual(details, {"torchBackend": "rocm7.2", "gpuVerified": False})
            self.assertEqual(runner.call_args.args[0][-3:-1], ["probe-gpu", "yue2"])
            self.assertTrue(hub.automatic_cpu("yue2", details))

    def test_incompatible_prior_venv_skips_gpu_probe(self):
        with patch.object(hub.subprocess, "run", return_value=SimpleNamespace(stdout=b"rocm7.1\n")) as runner:
            details = hub.probe_runtime(Path("pack"), "yue2", "cpu", lambda *args: None)
            self.assertEqual(details, {"torchBackend": "rocm7.1", "gpuVerified": False})
            runner.assert_called_once()

    def test_gpu_probe_crash_keeps_cpu_available(self):
        with patch.object(hub.subprocess, "run", side_effect=[SimpleNamespace(stdout=b"rocm7.2\n"),
                        hub.subprocess.CalledProcessError(-11, "probe-gpu")]):
            details = hub.probe_runtime(Path("pack"), "deformer", "rocm7.2", lambda *args: None)
            self.assertEqual(details, {"torchBackend": "rocm7.2", "gpuVerified": False})

    def test_repair_incomplete_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Build a real incomplete environment, as left by an interrupted venv.
            hub.subprocess.run([hub.sys.executable, "-I", "-B", "-m", "venv", "--without-pip",
                                str(root / "env")], check=True)
            python = hub.ensure_python(root)
            hub.subprocess.run([str(python), "-I", "-B", "-m", "pip", "--version"], check=True)

    def test_partial_yue2_weight_credits_only_bytes_present(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = {"weights": ("", "", hub.GIB + 5)}
            (root / "weights.part").write_bytes(b"12345")
            reserve = 22 * hub.GIB
            disk = SimpleNamespace(free=23 * hub.GIB - 1)
            with patch.object(hub.shutil, "disk_usage", return_value=disk):
                with self.assertRaisesRegex(ValueError, r"23\.0 GiB.*22\.9 GiB"):
                    hub.check_install_space(root, manifest, reserve, lambda *args: None)
                disk.free += 1
                hub.check_install_space(root, manifest, reserve, lambda *args: None)

    def test_repair_needs_room_to_replace_a_same_size_damaged_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = {"weights": ("https://huggingface.co/", hashlib.sha256(b"abc").hexdigest(), 3)}
            receipt = root / "installed.json"
            receipt.write_text("{}")
            target = root / "weights"
            target.write_bytes(b"bad")
            with patch.object(hub.shutil, "disk_usage", return_value=SimpleNamespace(free=hub.GIB)), \
                    patch.object(hub, "assets", return_value=manifest), \
                    patch.object(hub, "provision", side_effect=AssertionError("unexpected setup")):
                with self.assertRaisesRegex(ValueError, "free space"):
                    hub.install(root, "qwen4", lambda *args: None)
                self.assertEqual(receipt.read_text(), "{}")
                self.assertEqual(target.read_bytes(), b"bad")
                target.write_bytes(b"abc")
                hub.check_install_space(root, manifest, hub.GIB, lambda *args: None)
                target.rename(root / "weights.part")
                hub.check_install_space(root, manifest, hub.GIB, lambda *args: None)

    def test_reject_linked_download_scratch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = root / "original"
            original.write_bytes(b"existing")
            (root / "pack.part").hardlink_to(original)
            with self.assertRaisesRegex(ValueError, "Unsafe"):
                hub.download(root / "pack", ("https://huggingface.co/", "", 500), lambda _: None)
            self.assertEqual(original.read_bytes(), b"existing")

    def test_no_network_or_install_on_missing_inference(self):
        with tempfile.TemporaryDirectory() as temp, patch("urllib.request.urlopen",side_effect=AssertionError), \
                patch("subprocess.run", side_effect=AssertionError):
            root = Path(temp)
            for model in hub.MODELS:
                with self.assertRaises(FileNotFoundError):
                    hub.run(root,model,{},root,lambda *args:None)
                (root/"installed.json").write_text(json.dumps({"model":model,"format":1}))
                with self.assertRaises(FileNotFoundError):
                    hub.run(root,model,{},root,lambda *args:None)
                (root/"installed.json").unlink()

    def test_stable_load_runs_after_successful_conversion(self):
        order=[]
        with patch.dict(converter.os.environ, {"HF_TOKEN":"fixture","HF_TOKEN_PATH":"fixture"}), \
                patch.object(converter.subprocess,"run") as run, patch.object(converter,"DiffusersAudioSession") as load, \
                patch.object(converter,"report_progress"):
            def convert(*args,**kwargs):
                self.assertNotIn("HF_TOKEN",kwargs["env"])
                self.assertNotIn("HF_TOKEN_PATH",kwargs["env"])
                self.assertIn("--stage-stable",args[0])
                order.append("converted")
                return converter.subprocess.CompletedProcess([],0)
            run.side_effect=convert
            load.return_value.close.side_effect=lambda:order.append("loaded")
            converter.prepare(Path("source"),Path("destination"),Path("cache"))
            self.assertEqual(order,["converted","loaded"])
            run.side_effect=None
            run.return_value.returncode=1
            with self.assertRaises(SystemExit):
                converter.prepare(Path("source"),Path("destination"),Path("cache"))
            self.assertEqual(load.call_count,1)

if __name__=="__main__":
    unittest.main()

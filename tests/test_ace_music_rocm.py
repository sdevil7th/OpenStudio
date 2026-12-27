"""Exercise Flash's shared-memory routing with local CLI reports and KFD fixtures."""

import hashlib
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch

from tools import ace_music_install as flash


class FlashHardwareTests(unittest.TestCase):
    def setUp(self):
        self.gpu = {"index": 0, "vendor": "amd", "name": "AMD GPU", "family": "unknown",
                    "total_bytes": 2 * flash.GIB, "free_bytes": flash.GIB, "driver": None}
        self.hardware = {"os": "linux", "arch": "x86_64", "ram_bytes": 121 * flash.GIB,
                         "unified_memory": False, "gpus": [self.gpu], "simulated": False}
        self.plan = {"runtime": "rocm", "supported": False, "basis": "estimate"}

    def route(self, system="linux", gfx1151=True):
        result = SimpleNamespace(stdout=json.dumps({"hardware": self.hardware, "recommended": self.plan}))
        with patch.object(flash, "_platform", return_value=system), \
                patch.object(flash, "_gfx1151", return_value=gfx1151), \
                patch.object(flash.subprocess, "run", return_value=result):
            return flash._hardware(Path("ACE-Music"), {})

    def test_gfx1151_selects_ryzen_runtime_regardless_of_dedicated_memory_estimate(self):
        for gib, supported in ((2, False), (16, True)):
            with self.subTest(gib=gib):
                self.gpu["total_bytes"] = gib * flash.GIB
                self.plan["supported"] = supported
                self.assertEqual(self.route(), "rocm7.2")

    def test_missing_or_simulated_hardware_cannot_override_an_unsupported_estimate(self):
        for change in ({"simulated": True}, {"gpus": []}, {"gpus": [{}]},
                       {"gpus": [{"vendor": "unknown"}]}, {"gpus": [self.gpu, dict(self.gpu, index=1)]}):
            with self.subTest(change=change), patch.dict(self.hardware, change), self.assertRaises(RuntimeError):
                self.route()
        for key in ("gpus", "simulated"):
            with self.subTest(missing=key), patch.dict(self.hardware), self.assertRaises(RuntimeError):
                del self.hardware[key]
                self.route()

    def test_shared_memory_route_is_limited_to_linux_rocm_on_gfx1151(self):
        for system in ("windows", "darwin"):
            with self.subTest(system=system), self.assertRaises(RuntimeError):
                self.route(system)
        with self.assertRaises(RuntimeError):
            self.route(gfx1151=False)
        for backend in ("vllm", "mlx", "unknown"):
            with self.subTest(backend=backend), patch.dict(self.plan, runtime=backend), self.assertRaises(RuntimeError):
                self.route()

    def test_existing_routes_for_regular_amd_and_nvidia(self):
        self.plan["supported"] = True
        self.gpu["total_bytes"] = 16 * flash.GIB
        self.assertEqual(self.route(gfx1151=False), "rocm")
        self.gpu.update(vendor="nvidia", driver="610.88")
        self.plan["runtime"] = "vllm"
        self.assertEqual(self.route(), "vllm")


class FlashTopologyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.nodes = Path(temp.name) / "nodes"
        topology = patch.object(flash, "_KFD_NODES", self.nodes)
        topology.start()
        self.addCleanup(topology.stop)

    def node(self, index, target, vendor):
        directory = self.nodes / str(index)
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "properties").write_text(
            f"gfx_target_version {target}\nvendor_id {vendor}\ndevice_id {5510 if index else 0}\n"
            f"drm_render_minor {127 + index if index else 0}\n",
            encoding="ascii",
        )

    def test_cpu_node_is_ignored_but_another_gpu_makes_selection_ambiguous(self):
        self.node(0, 0, 0)
        self.assertFalse(flash._gfx1151())
        self.node(1, 110501, 4098)
        self.assertTrue(flash._gfx1151())
        self.node(2, 110000, 4098)
        self.assertFalse(flash._gfx1151())
        self.node(2, 110501, 4098)
        self.assertFalse(flash._gfx1151())

    def test_missing_or_unrecognised_topology_does_not_select_ryzen_runtime(self):
        self.assertFalse(flash._gfx1151())
        for target, vendor in ((110000, 4098), (110501, 0), ("unknown", 4098), ("", 4098)):
            with self.subTest(target=target, vendor=vendor):
                self.node(1, target, vendor)
                self.assertFalse(flash._gfx1151())


class FlashRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "Audio tools" / "ACE-Music"
        for sub in ("cache", "runtime/python", "runtime/tools", "models", "bin"):
            (self.root / sub).mkdir(exist_ok=True, parents=True)
        self.base = self.root / "runtime" / flash.ryzen.RUNTIME
        self.base.mkdir()
        self.python = self.root / "runtime/python/managed"
        self.python.write_bytes(b"test interpreter")
        self.env = flash._environment(self.root)
        self.progress = Mock()
        linux = patch.object(flash, "_platform", return_value="linux")
        linux.start()
        self.addCleanup(linux.stop)
        space = patch.object(flash, "_space")
        self.space = space.start()
        self.addCleanup(space.stop)
        for key, content in (("ORIGINAL_SHA", flash.ryzen.ORIGINAL_DECODER), ("WORKER_SHA", flash.ryzen.CPU_DECODER)):
            digest = patch.object(flash.ryzen, key, hashlib.sha256(content).hexdigest())
            digest.start()
            self.addCleanup(digest.stop)

    def fixture(self, venv):
        packages = venv / "lib/python3.12/site-packages/acemusic"
        packages.mkdir(parents=True)
        (venv / "bin").mkdir()
        try:
            (venv / "bin/python").symlink_to(self.python)
        except OSError:
            self.skipTest("Local symlinks unavailable")
        (venv / "pyvenv.cfg").write_text("version_info = 3.12")
        (packages / "engine.py").write_text("test")
        worker = packages / flash.ryzen.WORKER
        worker.parent.mkdir(parents=True)
        worker.write_bytes(flash.ryzen.CPU_DECODER)
        (venv.parent / "ready").write_text(flash.ryzen.RUNTIME)

    def test_decoder_routing_detaches_uv_cache_and_rejects_changed_workers(self):
        worker = self.root / "runtime/worker.py"
        source = self.root / "cache/original.py"
        source.write_bytes(flash.ryzen.ORIGINAL_DECODER)
        os.link(source, worker)
        flash._prepare_ryzen_worker(self.root, worker)
        self.assertEqual(source.read_bytes(), flash.ryzen.ORIGINAL_DECODER)
        self.assertEqual(worker.read_bytes(), flash.ryzen.CPU_DECODER)
        self.assertIn(b'device="cpu"', worker.read_bytes())
        worker.write_bytes(b"unexpected")
        with self.assertRaisesRegex(RuntimeError, "Unexpected"):
            flash._prepare_ryzen_worker(self.root, worker)
        self.assertEqual(worker.read_bytes(), b"unexpected")
        worker.write_bytes(flash.ryzen.ORIGINAL_DECODER)
        with patch.object(flash.ryzen, "WORKER_SHA", "bad"), self.assertRaisesRegex(RuntimeError, "decoder"):
            flash._prepare_ryzen_worker(self.root, worker)
        self.assertEqual(worker.read_bytes(), flash.ryzen.ORIGINAL_DECODER)

    def test_reverting_the_decoder_invalidates_the_private_runtime(self):
        self.fixture(self.base / "venv")
        worker = flash._runtime_files(self.root, "rocm7.2")[-2]
        worker.write_bytes(flash.ryzen.ORIGINAL_DECODER)
        with self.assertRaises(ValueError):
            flash._runtime_files(self.root, "rocm7.2")

    def test_repair_writes_to_fresh_private_slot_and_can_reuse_it(self):
        old = self.base / "venv"
        old.mkdir()
        untouched = old / "broken.py"
        untouched.write_text("old")
        with patch.object(flash, "_valid", return_value=True), \
                patch.object(flash.ryzen, "provision", side_effect=lambda uv, venv, *args: self.fixture(venv)) as install, \
                patch.object(flash.ryzen, "probe") as probe:
            flash._setup_ryzen(self.root, self.env, self.progress)
            new = flash._runtime_files(self.root, "rocm7.2")[1]
            self.assertNotEqual(new.parent.parent, old)
            self.assertEqual(untouched.read_text(), "old")
            self.assertEqual(new.resolve(), self.python)
            flash._setup_ryzen(self.root, self.env, self.progress)
            install.assert_called_once()
            self.assertEqual(probe.call_count, 2)
            probe.side_effect = flash.ryzen.LowMemory("try later")
            with self.assertRaisesRegex(flash.ryzen.LowMemory, "try later"):
                flash._setup_ryzen(self.root, self.env, self.progress)
            install.assert_called_once()

    def test_failed_device_check_never_publishes_or_leaves_a_new_slot(self):
        with patch.object(flash, "_valid", return_value=True), \
                patch.object(flash.ryzen, "provision", side_effect=lambda uv, venv, *args: self.fixture(venv)), \
                patch.object(flash.ryzen, "probe", side_effect=flash.ryzen.DeviceError("driver")):
            with self.assertRaises(flash.ryzen.DeviceError):
                flash._setup_ryzen(self.root, self.env, self.progress)
        self.assertEqual(list(self.base.iterdir()), [])

    def test_provision_reserves_missing_bytes_and_does_not_follow_wheel_links(self):
        wheel, _, size, _ = next(flash.ryzen.wheels(self.root / "cache"))
        self.assertIn("+rocm7.2", wheel.name)
        part = wheel.with_name(wheel.name + ".openstudio-part")
        part.write_bytes(b"123")
        self.assertEqual(flash._remaining(self.root, wheel, size), size - 3)
        self.space.side_effect = RuntimeError("space")
        with self.assertRaisesRegex(RuntimeError, "space"):
            flash._setup_ryzen(self.root, self.env, self.progress, 123)
        self.space.assert_called_once_with(self.root, 18 * flash.GIB + 120 + sum(w[1] for w in flash.ryzen.WHEELS))
        part.unlink()
        try:
            part.symlink_to(self.python)
        except OSError:
            self.skipTest("Local symlinks unavailable")
        with self.assertRaisesRegex(RuntimeError, "link"):
            flash._setup_ryzen(self.root, self.env, self.progress)

    def test_verify_under_pressure_preserves_published_snapshot(self):
        self.fixture(self.base / "venv")
        flash.executable(self.root).write_bytes(b"cli")
        flash._uv(self.root).write_bytes(b"uv")
        with patch.object(flash, "WEIGHTS", new={}), patch.object(flash, "_binary"), \
                patch.object(flash, "_hardware", return_value="rocm7.2"), patch.object(flash, "_check_programs"), \
                patch.object(flash, "_probe_runtime", side_effect=flash.ryzen.LowMemory("busy")), \
                patch.object(flash.ryzen, "provision") as provision:
            marker = self.root / flash.MARKER
            marker.write_text(json.dumps(flash._snapshot(self.root, "rocm7.2")))
            with self.assertRaises(flash.ryzen.LowMemory):
                flash._install(self.root, self.progress)
            self.assertEqual(flash.inspect_installation(self.root), "installed")
            provision.assert_not_called()

    def test_repair_never_installs_through_old_site_link(self):
        old = self.base / "venv"
        self.fixture(old)
        outside = self.root.parent / "outside"
        site = old / "lib/python3.12/site-packages"
        site.rename(outside)
        site.symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError, "link"):
            flash._runtime_files(self.root, "rocm7.2")
        with patch.object(flash, "_valid", return_value=True), \
                patch.object(flash.ryzen, "provision", side_effect=RuntimeError("deliberate stop")) as provision:
            with self.assertRaisesRegex(RuntimeError, "deliberate stop"):
                flash._setup_ryzen(self.root, self.env, self.progress)
            self.assertNotEqual(provision.call_args.args[1], old)
            self.assertFalse((self.base / "active").exists())
            self.assertEqual((outside / "acemusic/engine.py").read_text(), "test")

    def test_readback_rejects_redirected_config_and_external_python(self):
        venv = self.base / "venv"
        self.fixture(venv)
        config = venv / "pyvenv.cfg"
        moved = self.root.parent / "config"
        config.rename(moved)
        config.symlink_to(moved)
        with self.assertRaisesRegex(RuntimeError, "link"):
            flash._runtime_files(self.root, "rocm7.2")
        config.unlink()
        moved.rename(config)
        link = venv / "bin/python"
        link.unlink()
        link.symlink_to(config)
        with self.assertRaises(ValueError):
            flash._runtime_files(self.root, "rocm7.2")

    def test_verified_marker_selects_managed_python_and_offline_launch(self):
        venv = self.base / "venv"
        self.fixture(venv)
        flash.executable(self.root).write_bytes(b"cli")
        flash._uv(self.root).write_bytes(b"uv")
        with patch.object(flash, "WEIGHTS", new={}):
            marker = self.root / flash.MARKER
            marker.write_text(json.dumps(flash._snapshot(self.root, "rocm7.2")))
            self.assertEqual(flash.inspect_installation(self.root), "installed")
            with patch.object(flash, "_probe_runtime") as probe:
                worker_env, args = flash.service_config(self.root)
                probe.assert_called_once_with(self.root, "rocm7.2", worker_env)
                self.assertEqual(args, flash.ryzen.SERVE_ARGS)
                probe.side_effect = flash.ryzen.LowMemory("busy")
                with self.assertRaises(flash.ryzen.LowMemory):
                    flash.service_config(self.root)
            with patch.dict(flash.os.environ, {"ACEMUSIC_PYTHON": "/unsafe", "HSA_OVERRIDE_GFX_VERSION": "9.0.0",
                                              "LD_LIBRARY_PATH": "/other-rocm", "LD_PRELOAD": "/bad"}):
                env = flash.service_environment(self.root)
            self.assertEqual(env["ACEMUSIC_PYTHON"], str(venv / "bin/python"))
            self.assertEqual(env["ACEMUSIC_AUTO_CONFIG"], "0")
            self.assertEqual(env["MIOPEN_FIND_MODE"], "FAST")
            self.assertNotIn("HSA_OVERRIDE_GFX_VERSION", env)
            self.assertNotIn("LD_LIBRARY_PATH", env)
            self.assertNotIn("LD_PRELOAD", env)
            for key in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "UV_OFFLINE"):
                self.assertEqual(env[key], "1")
            data = json.loads(marker.read_text())
            data["runtime"] = "../../elsewhere"
            marker.write_text(json.dumps(data))
            self.assertEqual(flash.inspect_installation(self.root), "incomplete")
            self.assertNotIn("ACEMUSIC_PYTHON", flash.service_environment(self.root))


class FlashProbeTests(unittest.TestCase):
    def setUp(self):
        self.torch = Mock()
        self.torch.version.hip = "7.2.26015"
        self.torch.cuda.device_count.return_value = 1
        self.torch.cuda.get_device_properties.return_value.gcnArchName = "gfx1151:sramecc-:xnack-"
        self.torch.cuda.mem_get_info.return_value = (80 * flash.GIB, 97 * flash.GIB)
        available = patch.object(flash.ryzen, "_available_ram", return_value=None)
        self.ram = available.start()
        self.addCleanup(available.stop)

    def test_reject_invalid_memory_readings_and_verify_kernel_result(self):
        for report in [(0, 0), (-1, 20), (101, 100)]:
            self.torch.cuda.mem_get_info.return_value = report
            self.assertEqual(flash.ryzen.check_device(self.torch, 1), 3)
        self.torch.ones.assert_not_called()
        self.torch.cuda.mem_get_info.return_value = (80 * flash.GIB, 97 * flash.GIB)
        matrix = self.torch.ones.return_value = MagicMock()
        correct = matrix.__matmul__.return_value.__eq__.return_value
        correct.all.return_value.item.side_effect = [False, True]
        self.assertEqual(flash.ryzen.check_device(self.torch, 1), 3)
        self.assertEqual(flash.ryzen.check_device(self.torch, 1), 0)
        self.torch.ones.assert_called_with((128, 128), device="cuda:0", dtype=self.torch.bfloat16)
        self.torch.cuda.synchronize.assert_called_with(0)

    def test_wrong_build_wrong_gpu_and_no_bf16_fail_before_kernel(self):
        for hip in (None, "7.1.1", "7.20.0"):
            with patch.object(self.torch.version, "hip", hip):
                self.assertEqual(flash.ryzen.check_device(self.torch, 100), 3)
        self.torch.cuda.get_device_properties.return_value.gcnArchName = "gfx1100"
        self.assertEqual(flash.ryzen.check_device(self.torch, 100), 3)
        self.torch.cuda.get_device_properties.return_value.gcnArchName = "gfx1151"
        self.torch.cuda.is_bf16_supported.return_value = False
        self.assertEqual(flash.ryzen.check_device(self.torch, 100), 3)
        self.torch.ones.assert_not_called()

    def test_host_and_gpu_budgets_are_not_added(self):
        self.ram.return_value = flash.GIB
        self.assertEqual(flash.ryzen.check_device(self.torch, 6 * flash.GIB), 4)
        self.ram.return_value = 80 * flash.GIB
        self.torch.cuda.mem_get_info.return_value = (2 * flash.GIB, 97 * flash.GIB)
        self.assertEqual(flash.ryzen.check_device(self.torch, 6 * flash.GIB), 4)
        self.torch.ones.assert_not_called()

    def test_failed_probe_and_pressure_are_distinct_and_private(self):
        for status, kind in ((4, flash.ryzen.LowMemory), (3, flash.ryzen.DeviceError),
                             (-11, flash.ryzen.DeviceError), (1, RuntimeError)):
            with patch.object(flash.subprocess, "run", return_value=SimpleNamespace(returncode=status)), \
                    self.assertRaises(kind) as error:
                flash.ryzen.probe(Path("/private/python"), {"UV_PYTHON_INSTALL_DIR": "/private"}, 1000)
            self.assertNotIn("/private", str(error.exception))
            self.assertIs(type(error.exception), kind)


if __name__ == "__main__":
    unittest.main()

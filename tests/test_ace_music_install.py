"""Offline Flash installer contract. No network, downloads, CLI or GPU needed."""

import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error
import zipfile

from tools import ace_music_install as flash


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Response(io.BytesIO):
    def __init__(self, data, status=200, headers=None):
        super().__init__(data)
        self.status = status
        self.headers = headers or {}


class FlashInstallerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base / "ধ্বনি" / "ACE-Music"
        self.root.mkdir(parents=True)
        self.events = []
        self.platform = patch.object(flash, "_platform", return_value="windows")
        self.platform.start()
        self.addCleanup(self.platform.stop)
        self.patch(flash.shutil, "disk_usage", return_value=SimpleNamespace(free=50 * flash.GIB))

    def patch(self, owner, key, **kwargs):
        p = patch.object(owner, key, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def fixture(self):
        self.cli = self.write("bin/acemusic.exe", b"pinned executable")
        self.uv = self.write("runtime/tools/uv.exe", b"pinned uv")
        self.cli.chmod(0o700)
        self.uv.chmod(0o700)
        self.patch(flash, "CLI", new={"windows": flash.CLI["windows"]._replace(binary_sha=digest(self.cli.read_bytes()))})
        self.patch(flash, "UV", new={"windows": flash.UV["windows"]._replace(binary_sha=digest(self.uv.read_bytes()))})
        self.model = self.write("models/lm/model.safetensors", b"weights")
        self.patch(flash, "WEIGHTS", new={"lm/model.safetensors": (7, digest(b"weights"))})
        self.runtime = Path("runtime") / flash.RUNTIME
        self.write(self.runtime / "ready", flash.RUNTIME.encode())
        venv = self.runtime / "venv"
        self.write(venv / "Scripts/python.exe", b"python")
        self.write(venv / "pyvenv.cfg", b"version_info = 3.13\n")
        self.engine = self.write(venv / "Lib/site-packages/acemusic/engine.py", b"engine")
        self.patch(flash, "ENGINE_SHA", new=digest(b"engine"))
        self.setup = self.patch(flash, "_setup_runtime")
        self.probe = self.patch(flash, "_probe_runtime")
        self.patch(flash, "_hardware", return_value="vllm")
        self.network = self.patch(flash, "_open", side_effect=AssertionError("Unexpected network access"))

    def install(self):
        flash.install(self.root, lambda detail, progress: self.events.append((detail, progress)))

    def test_adopt_then_launch_without_weight_rehash(self):
        self.assertEqual(flash.inspect_installation(self.root), "missing")
        self.fixture()
        self.assertEqual(flash.inspect_installation(self.root), "available")
        with self.assertRaises(RuntimeError):
            flash.verify_installation(self.root)
        self.install()
        self.setup.assert_called_once()
        self.probe.assert_called_once()
        self.assertEqual(flash.inspect_installation(self.root), "installed")
        with patch.object(flash, "_digest", wraps=flash._digest) as calls:
            flash.verify_installation(self.root)
            self.assertNotIn(self.model, [call.args[0] for call in calls.call_args_list])
            self.assertIn(self.cli, [call.args[0] for call in calls.call_args_list])
        steps = [fraction for _, fraction in self.events]
        self.assertEqual(steps, sorted(steps))
        self.assertEqual((steps[0], steps[-1]), (0.0, 1.0))
        self.network.assert_not_called()

    def test_marker_invalidation_and_repair_keep_shared_source_and_library(self):
        self.fixture()
        self.install()
        song = self.write("songs/versions/my-music.wav", b"song")
        self.model.write_bytes(b"changed")
        stamp = self.model.stat().st_mtime_ns + 5_000_000_000
        os.utime(self.model, ns=(stamp, stamp))
        self.assertEqual(flash.inspect_installation(self.root), "incomplete")
        with self.assertRaises(RuntimeError):
            flash.verify_installation(self.root)
        shared = self.base / "original.safetensors"
        os.link(self.model, shared)
        self.network.side_effect = [Response(b"weights")]
        self.install()
        flash.verify_installation(self.root)
        self.assertEqual(self.model.read_bytes(), b"weights")
        self.assertEqual(shared.read_bytes(), b"changed")
        self.assertEqual(song.read_bytes(), b"song")

    def test_executable_tampering_detected_even_with_matching_file_stamp(self):
        self.fixture()
        self.install()
        for path in (self.cli, self.uv, self.engine):
            original = path.read_bytes()
            info = path.stat()
            with self.subTest(file=path.name):
                path.write_bytes(b"!" * len(original))
                os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))
                with self.assertRaisesRegex(RuntimeError, "program files"):
                    flash.verify_installation(self.root)
                path.write_bytes(original)
                os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))

    def test_malformed_marker_and_unknown_runtime_fail_closed(self):
        self.fixture()
        self.install()
        marker = self.root / flash.MARKER
        original = marker.read_bytes()
        for contents in (b"{", b"null", b" " * 32769):
            marker.write_bytes(contents)
            self.assertEqual(flash.inspect_installation(self.root), "incomplete")
        marker.write_bytes(original)
        self.write(self.runtime / "active", b"../../other")
        with self.assertRaises(RuntimeError):
            flash.verify_installation(self.root)

    def test_insufficient_space_stops_before_network_or_model_install(self):
        self.fixture()
        self.model.unlink()
        flash.shutil.disk_usage.return_value = SimpleNamespace(free=flash.GIB)
        with self.assertRaisesRegex(RuntimeError, "GiB"):
            self.install()
        self.network.assert_not_called()
        self.setup.assert_not_called()

    def test_exclusive_installation_lease_is_released(self):
        self.fixture()
        with flash._lock(self.root):
            with self.assertRaisesRegex(RuntimeError, "Another Flash"):
                self.install()
        self.install()
        flash.verify_installation(self.root)

    def test_installer_refuses_redirected_model_directory(self):
        self.fixture()
        existing = self.root / "models"
        other = self.base / "private-other"
        existing.rename(other)
        try:
            existing.symlink_to(other, target_is_directory=True)
        except OSError:
            self.skipTest("Link creation unavailable")
        with self.assertRaisesRegex(RuntimeError, "link"):
            self.install()
        self.assertEqual((other / "lm/model.safetensors").read_bytes(), b"weights")
        self.network.assert_not_called()

    def test_failed_runtime_does_not_publish_success_or_expose_raw_process_errors(self):
        self.fixture()
        self.setup.side_effect = OSError("SECRET-USER-PATH")
        with self.assertRaisesRegex(RuntimeError, "Could not prepare") as error:
            self.install()
        self.assertNotIn("SECRET-USER-PATH", str(error.exception))
        self.assertFalse((self.root / flash.MARKER).exists())

    def test_environment_is_local_offline_for_launch_and_does_not_mutate_parent(self):
        with patch.dict(os.environ, {"HF_TOKEN": "secret", "ACEMUSIC_PYTHON": "external",
                                      "UV_INDEX": "foreign", "PYTHONPATH": "other"}):
            env = flash.service_environment(self.root)
            self.assertEqual(os.environ["ACEMUSIC_PYTHON"], "external")
        for key in ("ACEMUSIC_PYTHON", "HF_TOKEN", "UV_INDEX", "PYTHONPATH"):
            self.assertNotIn(key, env)
        for key in ("UV_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_OFFLINE"):
            self.assertEqual(env[key], "1")
        for key in ("TMP", "TEMP", "HOME", "HF_HOME", "UV_CACHE_DIR", "ACEMUSIC_UV", "VLLM_CACHE_ROOT"):
            self.assertTrue(Path(env[key]).is_relative_to(self.root))
        self.assertEqual(env["ACEMUSIC_DECODER_HALF"], "0")

    def test_unsupported_and_simulated_hardware_are_rejected(self):
        for plan, simulated in [({"runtime": "rocm", "supported": True}, False),
                                ({"runtime": "vllm", "supported": False}, False),
                                ({"runtime": "vllm", "supported": True}, True)]:
            response = json.dumps({"recommended": plan, "hardware": {"simulated": simulated}})
            with patch.object(flash.subprocess, "run", return_value=SimpleNamespace(stdout=response)):
                with self.assertRaises(RuntimeError):
                    flash._hardware(self.root, {})

    def test_incompatible_cuda_driver_blocks_before_downloading_runtime(self):
        report = {"recommended": {"runtime": "vllm", "supported": True},
                  "hardware": {"gpus": [{"vendor": "nvidia", "driver": "572.42"}]}}
        with patch.object(flash.subprocess, "run", return_value=SimpleNamespace(stdout=json.dumps(report))):
            with self.assertRaisesRegex(RuntimeError, "580"):
                flash._hardware(self.root, {})
        report["hardware"]["gpus"][0]["driver"] = "610.88"
        with patch.object(flash.subprocess, "run", return_value=SimpleNamespace(stdout=json.dumps(report))):
            self.assertEqual(flash._hardware(self.root, {}), "vllm")

    def test_runtime_probe_precedes_any_new_weight_download(self):
        self.fixture()
        self.model.unlink()
        self.probe.side_effect = RuntimeError("No GPU")
        with self.assertRaisesRegex(RuntimeError, "No GPU"):
            self.install()
        self.network.assert_not_called()
        self.assertFalse((self.root / flash.MARKER).exists())

    def test_setup_arguments_are_distinct_from_apple_service_arguments(self):
        with patch.object(flash, "_platform", return_value="darwin"), patch.object(flash.subprocess, "Popen") as popen:
            child = popen.return_value.__enter__.return_value
            child.returncode = 0
            flash._setup_runtime(self.root, {}, lambda *_: None)
            args = popen.call_args.args[0]
            self.assertEqual(args[1:4], ["setup", "--model", "flash"])
            self.assertEqual(args[args.index("--precision") + 1], "bf16")
            self.assertNotIn("--bits", args)
            self.assertNotIn("--with-drafter", args)
            self.assertEqual(popen.call_args.kwargs["stdout"], flash.subprocess.DEVNULL)
            self.assertEqual(popen.call_args.kwargs["stderr"], flash.subprocess.DEVNULL)

    def test_apple_and_rocm_device_profiles(self):
        for system, backend in (("darwin", "mlx"), ("linux", "rocm")):
            response = json.dumps({"recommended": {"runtime": backend, "supported": True}, "hardware": {}})
            with patch.object(flash, "_platform", return_value=system), \
                    patch.object(flash.subprocess, "run", return_value=SimpleNamespace(stdout=response)):
                self.assertEqual(flash._hardware(self.root, {}), backend)

    def download(self, data=b"abcde", notify=lambda _: None):
        flash._download(self.root, "https://example.invalid", self.root / "item", len(data), digest(data), notify)

    def test_cancellation_resumes_only_matching_range_and_never_commits_partial(self):
        stored = self.write("item", b"previous")
        with patch.object(flash, "_open", return_value=Response(b"abc")):
            with self.assertRaisesRegex(RuntimeError, "cancel"):
                self.download(notify=lambda _: (_ for _ in ()).throw(RuntimeError("cancel")))
        self.assertEqual(stored.read_bytes(), b"previous")
        with patch.object(flash, "_open", return_value=Response(b"de", 206, {"Content-Range": "bytes 3-4/5"})) as req:
            self.download()
        self.assertEqual(req.call_args.args[1], 3)
        self.assertEqual(stored.read_bytes(), b"abcde")

    def test_ignored_range_restarts_and_bad_range_is_rejected(self):
        self.write("item.openstudio-part", b"ab")
        with patch.object(flash, "_open", return_value=Response(b"cde", 206, {"Content-Range": "bytes 3-4/5"})):
            with self.assertRaisesRegex(RuntimeError, "range"):
                self.download()
        with patch.object(flash, "_open", return_value=Response(b"abcde")):
            self.download()
        self.assertEqual((self.root / "item").read_bytes(), b"abcde")

    def test_integrity_and_network_errors_retain_current_file_and_redact_signed_urls(self):
        stored = self.write("item", b"previous")
        with patch.object(flash, "_open", return_value=Response(b"XXXXX")):
            with self.assertRaisesRegex(RuntimeError, "verification"):
                self.download()
        self.assertEqual(stored.read_bytes(), b"previous")
        with patch.object(flash.time, "sleep"), patch.object(flash, "_open", side_effect=urllib.error.URLError("secret")):
            with self.assertRaisesRegex(RuntimeError, "interrupted") as error:
                self.download()
            self.assertNotIn("secret", str(error.exception))

    def test_hardlinked_partial_cannot_modify_user_file(self):
        other = self.write("user-file", b"private")
        os.link(other, self.root / "item.openstudio-part")
        with self.assertRaisesRegex(RuntimeError, "private"):
            self.download()
        self.assertEqual(other.read_bytes(), b"private")

    def test_binary_uses_pinned_archive_and_executable_and_extracts_one_member(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("../../other", b"other")
            z.writestr("acemusic.exe", b"cli")
        raw = archive.getvalue()
        spec = flash.Binary("asset", len(raw), digest(raw), "acemusic.exe", digest(b"cli"))
        target = flash.executable(self.root)
        target.parent.mkdir()
        with patch.object(flash, "_open", side_effect=[Response(raw), Response(raw)]):
            with self.assertRaisesRegex(RuntimeError, "program verification"):
                flash._binary(self.root, target, spec._replace(binary_sha=digest(b"other")), "org/repo")
            self.assertFalse(target.exists())
            flash._binary(self.root, target, spec, "org/repo")
        self.assertEqual(target.read_bytes(), b"cli")
        self.assertFalse((self.root.parent / "other").exists())

    def test_insecure_redirect_refused(self):
        with self.assertRaises(RuntimeError):
            flash._SecureRedirect().redirect_request(None, None, 302, "", {}, "http://example.invalid")


if __name__ == "__main__":
    unittest.main()

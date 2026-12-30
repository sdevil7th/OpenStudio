"""Run the lifecycle against an isolated fake owner, never a real model."""

import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import ace_music_service as svc


class CliTests(unittest.TestCase):
    def test_isolated_install_status_and_verification_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            scripts = Path(temp)
            for script in ("ace_music_service.py", "ace_music_flash.py"):
                shutil.copyfile(TOOLS / script, scripts / script)
            # This exercises the same isolated import as the JUCE process.
            # Never import the production installer in this test.
            (scripts / "ace_music_install.py").write_text(
                "def inspect_installation(root): return 'available'\n"
                "def install(root, progress): progress('Verifying local models', 0.7)\n"
                "def verify_installation(root):\n"
                "    if root.name == 'fail': raise OSError('untrusted private output')\n",
                encoding="utf-8")

            def invoke(action, folder):
                # The developer may have a live service on the default port.
                # This fixture only needs an unused loopback port for the bind check.
                for port in range(23784, 23764, -1):
                    try:
                        svc.check_port(port)
                    except svc.ServiceError:
                        continue
                    break
                else:
                    self.skipTest("No unused local Flash test port")
                result = subprocess.run([sys.executable, "-I", "-S", "-u", "-X", "utf8",
                                         scripts / "ace_music_service.py", "--action", action,
                                         "--root", scripts / folder], capture_output=True, timeout=10,
                                        env=dict(os.environ, OPENSTUDIO_ACE_MUSIC_PORT=str(port)))
                self.assertFalse(result.stderr)
                self.assertNotIn(b"untrusted private output", result.stdout)
                return result.returncode, [json.loads(line)["state"] for line in result.stdout.splitlines()]

            self.assertEqual(invoke("status", "service"), (0, ["available"]))
            self.assertEqual(invoke("install", "service"), (0, ["installing", "installing", "installed"]))
            self.assertEqual(invoke("install", "fail"), (1, ["installing", "installing", "error"]))


class LocalFixture(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.calls.append((self.path, self.client_address))
        data = json.dumps(self.server.info).encode()
        self.send_response(200)
        if self.server.drop_connection:
            self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        self.server.calls.append((self.path, self.client_address))
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.send_response(202)
        self.send_header("Content-Length", "0")
        self.end_headers()


class StopTests(unittest.TestCase):
    def setUp(self):
        self.host = ThreadingHTTPServer(("127.0.0.1", 0), LocalFixture)
        self.host.info = {"busy": False, "current": None, "running": [], "queued": [], "readiness": "ready"}
        self.host.calls = []
        self.host.drop_connection = False
        self.port = self.host.server_port
        self.child = Mock(pid=os.getpid())
        self.child.poll.return_value = None
        thread = threading.Thread(target=self.host.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.host.server_close)
        self.addCleanup(thread.join, 1)
        self.addCleanup(self.host.shutdown)

    def test_port_conflict_does_not_even_probe_existing_service(self):
        with self.assertRaisesRegex(svc.ServiceError, "unavailable"):
            svc.check_port(self.port)
        self.assertFalse(self.host.calls)

    @unittest.skipUnless(os.name == "nt", "Win32 TCP endpoint ownership")
    def test_windows_requires_exact_owner_of_connected_socket(self):
        self.child.pid = 0
        self.assertFalse(svc.request_stop(self.child, self.port))
        self.assertFalse(self.host.calls)
        self.child.pid = os.getpid()
        self.assertTrue(svc.request_stop(self.child, self.port))
        self.assertEqual([path for path, _ in self.host.calls], ["/api/info", "/api/shutdown"])
        self.assertEqual(self.host.calls[0][1], self.host.calls[1][1])
        self.child.terminate.assert_not_called()

    @unittest.skipUnless(os.name == "posix", "POSIX signal handling")
    def test_posix_never_posts_shutdown(self):
        self.assertTrue(svc.request_stop(self.child, self.port))
        self.child.terminate.assert_called_once()
        self.assertEqual([path for path, _ in self.host.calls], ["/api/info"])

    @unittest.skipUnless(os.name == "nt", "Win32 TCP endpoint ownership")
    def test_close_does_not_retry_shutdown_on_new_connection(self):
        self.host.drop_connection = True
        self.assertFalse(svc.request_stop(self.child, self.port))
        self.assertEqual([path for path, _ in self.host.calls], ["/api/info"])
        self.child.terminate.assert_not_called()

    def test_busy_queued_or_unknown_never_stopped(self):
        for info in [{"busy": True}, {"busy": False, "queued": ["abc"]}, {"busy": False, "running": ["abc"]},
                     {"busy": False, "current": "abc"}, {"busy": False, "readiness": "profiling"}, {}]:
            with self.subTest(info=info):
                self.host.info = info
                self.assertFalse(svc.request_stop(self.child, self.port))
        self.assertFalse(any(path == "/api/shutdown" for path, _ in self.host.calls))
        self.child.terminate.assert_not_called()


class SupervisorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "Music models"
        self.marker = Path(temp.name) / "stop"
        self.install = Mock()
        self.install.service_config.return_value = ({"ACEMUSIC_DECODER_HALF": "0"}, ())
        exe = self.root / "bin" / "acemusic.exe"
        exe.parent.mkdir(parents=True)
        exe.touch()
        self.install.executable.return_value = exe
        self.child = Mock()
        self.child.stderr = io.BytesIO(b"private song text\nacemusic Rust service at http://127.0.0.1:23784\n")
        self.child.poll.return_value = None
        self.child.wait.side_effect = lambda timeout: setattr(self.child.poll, "return_value", 0)
        self.events = []
        for name, target in (("POLL_SECONDS", 0.01), ("START_TIMEOUT", 4), ("emit", self.capture),
                             ("check_port", Mock()), ("request_stop", Mock(return_value=True))):
            self.mock(svc, name, target)
        self.mock(svc.flash, "local_port", Mock(return_value=23784))
        self.mock(svc.flash, "LocalService", Mock())
        self.mock(subprocess, "Popen", Mock(return_value=self.child))

    def mock(self, obj, name, target):
        mocked = patch.object(obj, name, target)
        mocked.start()
        self.addCleanup(mocked.stop)

    def capture(self, state, message, progress=None):
        self.events.append((state, message, progress))

    def start(self):
        svc.perform(self.install, "start", self.root, self.marker)

    def test_read_only_inspection_never_installs_or_starts(self):
        for state in ("missing", "incomplete", "available", "installed"):
            self.install.inspect_installation.return_value = state
            svc.perform(self.install, "status", self.root, None)
            self.assertEqual(self.events[-1][0], state)
        self.install.install.assert_not_called()
        self.install.verify_installation.assert_not_called()
        subprocess.Popen.assert_not_called()

    def test_install_cannot_change_files_used_by_an_external_service(self):
        svc.check_port.side_effect = svc.ServiceError("Port occupied")
        with self.assertRaises(svc.ServiceError):
            svc.perform(self.install, "install", self.root, None)
        self.install.install.assert_not_called()
        subprocess.Popen.assert_not_called()

    def test_install_and_verify_before_success(self):
        self.install.install.side_effect = lambda root, progress: progress("Downloading model", 0.33)
        svc.perform(self.install, "install", self.root, None)
        self.install.verify_installation.assert_called_once_with(self.root)
        self.assertEqual([item[0] for item in self.events], ["installing", "installing", "installed"])
        self.assertEqual(self.events[1][2], 0.33)
        self.install.verify_installation.side_effect = RuntimeError("Invalid files")
        with self.assertRaises(RuntimeError):
            svc.perform(self.install, "install", self.root, None)
        self.assertNotEqual(self.events[-1][0], "installed")
        subprocess.Popen.assert_not_called()

    def test_invalid_root_or_stop_file_fails_closed(self):
        for root, marker in [(Path("relative"), self.marker), (Path(self.root.anchor), self.marker),
                             (self.root, None), (self.root, Path("marker"))]:
            with self.assertRaises(svc.ServiceError):
                svc.perform(self.install, "start", root, marker)
        subprocess.Popen.assert_not_called()

    def test_preexisting_marker_prevents_start(self):
        self.marker.touch()
        self.start()
        self.assertEqual(self.events[-1][0], "stopped")
        subprocess.Popen.assert_not_called()

    def test_stop_during_device_probe_cannot_start_a_service(self):
        for fails in (False, True):
            def probe(root):
                self.marker.touch()
                if fails:
                    raise RuntimeError("GPU is busy")
                return {}, ()

            self.install.service_config.side_effect = probe
            self.start()
            self.assertEqual(self.events[-1][0], "stopped")
            self.marker.unlink()
            subprocess.Popen.assert_not_called()
            svc.request_stop.assert_not_called()

    def test_stop_while_starting_retires_only_own_process(self):
        self.child.stderr = io.BytesIO(b"loading\n")
        subprocess.Popen.side_effect = lambda *args, **kwargs: (self.marker.touch(), self.child)[1]
        self.start()
        svc.request_stop.assert_not_called()
        self.child.terminate.assert_called_once()
        self.assertEqual(self.events[-1][0], "stopped")

    def test_start_requires_verified_install(self):
        self.install.verify_installation.side_effect = RuntimeError("Verify first")
        with self.assertRaisesRegex(RuntimeError, "Verify first"):
            self.start()
        subprocess.Popen.assert_not_called()

    def test_private_rocm_worker_flags_and_interpreter_reach_the_service(self):
        from tools.ace_music_rocm import SERVE_ARGS
        env = {"ACEMUSIC_PYTHON": "/managed/bin/python"}
        with patch.object(sys, "platform", "linux"):
            svc.launch(self.install, self.root, 23784, env, SERVE_ARGS)
        (args,), options = subprocess.Popen.call_args
        self.assertEqual(args[-11:], ["--precision", "bf16", "--staged", "--backend", "pytorch",
                                      "--lm-backend", "transformers", "--lm-device", "cuda",
                                      "--audio-device", "cuda"])
        self.assertEqual(options["env"]["ACEMUSIC_PYTHON"], "/managed/bin/python")

    def test_foreground_launch_and_graceful_stop(self):
        svc.flash.LocalService.return_value.check.side_effect = lambda **kwargs: self.marker.touch()
        self.start()
        svc.flash.LocalService.return_value.check.assert_called_once_with(require_idle=False)
        self.install.verify_installation.assert_called_once_with(self.root)
        args, kwargs = subprocess.Popen.call_args
        cmd = args[0]
        self.assertEqual(cmd[0], str(self.install.executable.return_value))
        self.assertEqual(cmd[1:4], ["serve", "--model", "flash"])
        self.assertEqual(cmd[cmd.index("--port") + 1], "23784")
        self.assertEqual(cmd[-3:], ["--bits", "16", "--staged"] if sys.platform == "darwin"
                         else ["--precision", "bf16", "--staged"])
        self.assertEqual(kwargs["env"]["ACEMUSIC_HOST"], "http://127.0.0.1:23784")
        self.assertFalse(kwargs.get("shell"))
        self.assertFalse(kwargs.get("start_new_session"))
        self.assertEqual(kwargs["cwd"], self.root)
        self.assertEqual(kwargs["stdout"], subprocess.DEVNULL)
        self.assertNotIn("private song text", str(self.events))
        self.assertEqual([ev[0] for ev in self.events[-3:]], ["ready", "stopping", "stopped"])
        svc.request_stop.assert_called_once_with(self.child, 23784)
        self.child.terminate.assert_not_called()

    def test_wrong_port_announcement_cannot_attach(self):
        self.child.stderr = io.BytesIO(b"acemusic Rust service at http://127.0.0.1:23765\n")
        svc.START_TIMEOUT = 0.1
        with self.assertRaisesRegex(svc.ServiceError, "too long"):
            self.start()
        svc.flash.LocalService.return_value.check.assert_not_called()
        svc.request_stop.assert_not_called()
        self.child.terminate.assert_called_once()

    def test_child_exit_during_probe_cannot_be_ready(self):
        svc.flash.LocalService.return_value.check.side_effect = lambda **kwargs: setattr(self.child.poll, "return_value", 1)
        with self.assertRaisesRegex(svc.ServiceError, "exited unexpectedly"):
            self.start()
        self.assertFalse(any(state == "ready" for state, _, _ in self.events))
        svc.request_stop.assert_not_called()

    def test_refuses_busy_stop_then_waits_for_new_request(self):
        svc.flash.LocalService.return_value.check.side_effect = lambda **kwargs: self.marker.touch()
        svc.request_stop.side_effect = [False, True]

        def record(state, message, progress=None):
            self.capture(state, message, progress)
            if "idle" in message:
                self.assertFalse(self.marker.exists())
                self.assertEqual(state, "ready")
                self.child.terminate.assert_not_called()
                self.marker.touch()

        self.mock(svc, "emit", record)
        self.start()
        self.assertEqual(svc.request_stop.call_count, 2)
        self.assertEqual(self.events[-1][0], "stopped")
        self.child.terminate.assert_not_called()

    def test_startup_failure_never_echoes_raw_child_logs(self):
        self.child.poll.return_value = 1
        with self.assertRaisesRegex(svc.ServiceError, "exited unexpectedly") as ctx:
            self.start()
        self.assertNotIn("private song text", str(ctx.exception))
        svc.request_stop.assert_not_called()

    def test_shutdown_timeout_retires_child_and_reports_error(self):
        self.child.wait.side_effect = [subprocess.TimeoutExpired("acemusic", 1), 0]
        with self.assertRaisesRegex(svc.ServiceError, "did not exit cleanly"):
            svc.stop(self.child, 23784, True)
        self.child.kill.assert_called_once()
        self.assertNotIn("stopped", [state for state, _, _ in self.events])

    def test_heartbeat_while_warming_is_not_ready(self):
        def warming(**kwargs):
            self.marker.touch()
            raise svc.flash.Loading("Loading")

        svc.flash.LocalService.return_value.check.side_effect = warming
        self.start()
        self.assertNotIn("ready", [state for state, _, _ in self.events])
        svc.request_stop.assert_called_once_with(self.child, 23784)
        self.child.wait.assert_called_once_with(timeout=svc.WARMUP_STOP_TIMEOUT)
        self.assertGreater(svc.WARMUP_STOP_TIMEOUT, svc.STOP_TIMEOUT)
        self.assertIn("Cancelling startup", self.events[-2][1])


if __name__ == "__main__":
    unittest.main()

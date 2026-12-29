import importlib.util
import io
import os
from email.message import Message
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock


spec = importlib.util.spec_from_file_location(
    "openstudio_builder", Path(__file__).resolve().parents[1] / "build.py"
)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


def wait_for_file(path):
    deadline = time.monotonic() + 5
    while not path.exists() and time.monotonic() < deadline:
        time.sleep(0.01)
    if not path.exists():
        raise AssertionError(f"Child did not create {path}")


def process_is_running(pid):
    try:
        state = Path(f"/proc/{pid}/stat").read_text().rsplit(") ", 1)[1][0]
        return state != "Z"
    except FileNotFoundError:
        return False


@unittest.skipUnless(sys.platform.startswith("linux"), "Linux process-group integration")
class PosixLifecycleTests(unittest.TestCase):
    def tearDown(self):
        builder.cleanup()

    def test_unrelated_openstudio_survives_owned_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            ready = Path(directory) / "sentinel-ready"
            sentinel_code = (
                "import ctypes,time; from pathlib import Path; "
                "ctypes.CDLL(None).prctl(15,b'OpenStudio',0,0,0); "
                f"Path({str(ready)!r}).touch(); time.sleep(60)"
            )
            sentinel = subprocess.Popen(
                [sys.executable, "-c", sentinel_code], start_new_session=True
            )
            try:
                wait_for_file(ready)
                self.assertIsNone(sentinel.poll())
                builder.cpp_process = builder.start_owned_process(
                    [sys.executable, "-c", "import time; time.sleep(60)"]
                )
                owned = builder.cpp_process
                self.assertEqual(os.getpgid(owned.pid), owned.pid)
                self.assertNotEqual(os.getpgid(owned.pid), os.getpgrp())
                builder.cleanup()
                self.assertIsNotNone(owned.poll())
                self.assertIsNone(sentinel.poll())
                builder.cleanup()  # Repeated cleanup must remain harmless.
                self.assertIsNone(sentinel.poll())
            finally:
                sentinel.terminate()
                sentinel.wait(timeout=5)

    def test_cleanup_removes_sigterm_ignoring_child_after_parent_exit(self):
        with tempfile.TemporaryDirectory() as directory:
            child_pid_file = Path(directory) / "child.pid"
            child_code = (
                "import os,signal,time; from pathlib import Path; "
                "signal.signal(signal.SIGTERM,signal.SIG_IGN); "
                f"Path({str(child_pid_file)!r}).write_text(str(os.getpid())); "
                "time.sleep(60)"
            )
            parent_code = (
                "import subprocess,sys,time; from pathlib import Path; "
                f"subprocess.Popen([sys.executable,'-c',{child_code!r}]); "
                f"ready=Path({str(child_pid_file)!r}); "
                "exec('while not ready.exists(): time.sleep(0.01)')"
            )
            owned = builder.start_owned_process([sys.executable, "-c", parent_code])
            try:
                wait_for_file(child_pid_file)
                child_pid = int(child_pid_file.read_text())
                self.assertEqual(owned.wait(timeout=5), 0)
                self.assertTrue(process_is_running(child_pid))
                builder.stop_owned_process(owned, timeout_seconds=0.15)
                deadline = time.monotonic() + 1
                while process_is_running(child_pid) and time.monotonic() < deadline:
                    time.sleep(0.01)
                self.assertFalse(process_is_running(child_pid))
            finally:
                builder.stop_owned_process(owned, timeout_seconds=0.1)

    def test_refuses_to_signal_builder_group(self):
        process = mock.Mock(pid=os.getpgrp())
        with mock.patch.object(builder.os, "killpg") as signal_group:
            with self.assertRaisesRegex(RuntimeError, "builder's own process group"):
                builder.stop_owned_process(process)
        signal_group.assert_not_called()


class AppLaunchTests(unittest.TestCase):
    def test_mac_launches_resolved_debug_bundle_and_waits(self):
        with tempfile.TemporaryDirectory() as directory:
            bundle = Path(directory) / "Output folder" / "Debug" / "OpenStudio.app"
            binary = bundle / "Contents" / "MacOS" / "OpenStudio"
            binary.parent.mkdir(parents=True)
            binary.touch()
            with mock.patch.object(builder.platform, "system", return_value="Darwin"), \
                    mock.patch.object(builder, "get_cpp_exe_path", return_value=str(binary)), \
                    mock.patch.object(builder, "start_owned_process") as start, \
                    mock.patch.object(builder, "cpp_process", None):
                start.return_value.wait.return_value = 0
                builder.run_cpp_app()
                command, = start.call_args.args
                self.assertEqual(command[:2], ["/usr/bin/xcrun", "swift"])
                self.assertEqual(command[2], "-module-cache-path")
                self.assertEqual(Path(command[-2]).name, "run-macos-debug.swift")
                self.assertTrue(Path(command[-2]).is_file())
                self.assertEqual(command[-1], str(bundle.resolve()))
                start.return_value.wait.assert_called_once_with()

    def test_mac_launch_failure_stops_without_bare_binary_retry(self):
        with mock.patch.object(builder.platform, "system", return_value="Darwin"), \
                mock.patch.object(builder.os.path, "exists", return_value=True), \
                mock.patch.object(builder, "start_owned_process") as start, \
                mock.patch.object(builder, "cpp_process", None):
            start.return_value.wait.return_value = 1
            with self.assertRaises(SystemExit) as raised:
                builder.run_cpp_app()
            self.assertEqual(raised.exception.code, 1)
            start.assert_called_once()

    def test_other_platforms_keep_launching_the_executable(self):
        for system in ("Windows", "Linux"):
            with self.subTest(system=system), \
                    mock.patch.object(builder.platform, "system", return_value=system), \
                    mock.patch.object(builder.os.path, "exists", return_value=True), \
                    mock.patch.object(builder, "start_owned_process") as start, \
                    mock.patch.object(builder, "cpp_process", None):
                builder.run_cpp_app()
                self.assertEqual(start.call_args.args[0], [builder.get_cpp_exe_path("Debug")])


class WindowsLifecycleTests(unittest.TestCase):
    def test_runtime_setup_uses_windows_powershell_modules(self):
        with mock.patch.dict(os.environ, {"PSMODULEPATH": "powershell-7-modules"}), \
                mock.patch.object(builder.platform, "system", return_value="Windows"), \
                mock.patch.object(builder.os.path, "exists", return_value=True), \
                mock.patch.object(builder, "run_command") as run:
            builder.build_backend("debug")
        setup = run.call_args_list[0]
        self.assertEqual(setup.args[0][0], "powershell.exe")
        self.assertIn("-Development", setup.args[0])
        self.assertNotIn("PSMODULEPATH", {key.upper() for key in setup.kwargs["env"]})
        self.assertNotIn("env", run.call_args_list[1].kwargs)

    def test_dev_run_leaves_preexisting_apps_alone(self):
        with mock.patch.object(sys, "argv", ["build.py", "dev", "--run"]), \
                mock.patch.object(builder.platform, "system", return_value="Windows"), \
                mock.patch.object(builder, "build_frontend"), mock.patch.object(builder, "build_backend"), \
                mock.patch.object(builder, "start_vite_server") as server, \
                mock.patch.object(builder, "run_cpp_app") as app, mock.patch.object(subprocess, "run") as run:
            builder.main()
        server.assert_called_once_with()
        app.assert_called_once_with(packaged=False)
        run.assert_not_called()

    def test_windows_cleanup_stops_only_its_live_child_tree(self):
        child = mock.Mock(pid=4321)
        child.poll.return_value = None
        with mock.patch.object(builder.os, "name", "nt"), \
                mock.patch.object(builder.platform, "system", return_value="Windows"), \
                mock.patch.object(subprocess, "run") as run:
            builder.stop_owned_process(child)
        self.assertEqual(run.call_args.args[0], ["taskkill", "/F", "/T", "/PID", "4321"])
        child.wait.assert_called_once()


class ViteStartupTests(unittest.TestCase):
    index = b'<title>OpenStudio</title><div id="root"></div><script src="/@vite/client"></script><script type="module" src="./src/main.tsx"></script>'

    def response(self, path, content, content_type, session="owned", status=200):
        response = io.BytesIO(content)
        response.status = status
        response.geturl = lambda: builder.VITE_DEV_URL + path
        response.headers = Message()
        response.headers["Content-Type"] = content_type
        response.headers["X-OpenStudio-Dev-Session"] = session
        return response

    def test_owned_live_index_and_entry(self):
        opener = mock.Mock()
        opener.open.side_effect = [self.response("/", self.index, "text/html"),
                                   self.response("/src/main.tsx", b"import '/src/App.tsx'", "text/javascript")]
        builder.check_vite_frontend(opener, builder.VITE_DEV_URL, "owned")
        self.assertEqual([call.args[0] for call in opener.open.call_args_list],
                         [builder.VITE_DEV_URL + "/", builder.VITE_DEV_URL + "/src/main.tsx"])

    def test_other_server_and_packaged_shell_are_rejected(self):
        for index, session in ((self.index, "other"), (b'<div id="root"></div>', "owned")):
            with self.subTest(session=session), self.assertRaises(ValueError):
                opener = mock.Mock()
                opener.open.return_value = self.response("/", index, "text/html", session)
                builder.check_vite_frontend(opener, builder.VITE_DEV_URL, "owned")

    def test_missing_or_wrong_application_entry_is_rejected(self):
        for status, mime, body in ((404, "text/javascript", b"missing"), (200, "text/html", self.index),
                                   (200, "text/javascript", b"")):
            with self.subTest(status=status, mime=mime), self.assertRaises(ValueError):
                opener = mock.Mock()
                opener.open.side_effect = [self.response("/", self.index, "text/html"),
                                           self.response("/src/main.tsx", body, mime, status=status)]
                builder.check_vite_frontend(opener, builder.VITE_DEV_URL, "owned")

    def test_launch_flags_are_process_local(self):
        with mock.patch.dict(os.environ, {"OPENSTUDIO_FORCE_PACKAGED_UI": "1"}), \
                mock.patch.object(builder.os.path, "exists", return_value=True), \
                mock.patch.object(builder, "start_owned_process") as start, \
                mock.patch.object(builder, "wait_for_vite_frontend", return_value=True) as verified, \
                mock.patch.object(builder, "vite_process", None), mock.patch.object(builder, "cpp_process", None):
            start.return_value.wait.return_value = 0
            builder.start_vite_server()
            builder.run_cpp_app()
            server, app = start.call_args_list
            session = server.kwargs["env"]["OPENSTUDIO_VITE_DEV_SESSION"]
            verified.assert_called_once_with(builder.VITE_DEV_URL, session)
            self.assertEqual(app.kwargs["env"]["OPENSTUDIO_LAUNCHER_VERIFIED_VITE"], "1")
            self.assertEqual(app.kwargs["env"]["OPENSTUDIO_FORCE_PACKAGED_UI"], "1")
            self.assertNotIn("OPENSTUDIO_VITE_DEV_SESSION", app.kwargs["env"])
            self.assertNotIn("OPENSTUDIO_LAUNCHER_VERIFIED_VITE", os.environ)

    def test_unavailable_vite_launches_only_verified_local_assets(self):
        server = mock.Mock()
        for failure in (server, OSError("could not start npm")):
            with self.subTest(failure=failure), \
                    mock.patch.object(sys, "argv", ["build.py", "dev", "--run"]), \
                    mock.patch.dict(os.environ, {"OPENSTUDIO_LAUNCHER_VERIFIED_VITE": "1"}), \
                    mock.patch.object(builder, "build_frontend"), mock.patch.object(builder, "build_backend"), \
                    mock.patch.object(builder.os.path, "exists", return_value=True), \
                    mock.patch.object(builder, "start_owned_process", side_effect=[failure, mock.Mock(**{"wait.return_value": 0})]) as start, \
                    mock.patch.object(builder, "wait_for_vite_frontend", return_value=False), \
                    mock.patch.object(builder, "stop_owned_process") as stop, \
                    mock.patch.object(builder, "verify_packaged_frontend") as verify, \
                    mock.patch.object(builder, "vite_process", None), mock.patch.object(builder, "cpp_process", None):
                builder.main()
                if failure is server:
                    stop.assert_called_once_with(server)
                else:
                    stop.assert_not_called()
                self.assertIsNone(builder.vite_process)
                verify.assert_called_once_with(builder.get_cpp_exe_path("Debug"))
                env = start.call_args.kwargs["env"]
                self.assertEqual(env["OPENSTUDIO_FORCE_PACKAGED_UI"], "1")
                self.assertNotIn("OPENSTUDIO_LAUNCHER_VERIFIED_VITE", env)
                self.assertEqual(os.environ["OPENSTUDIO_LAUNCHER_VERIFIED_VITE"], "1")

    def test_packaged_fallback_rejects_stale_or_missing_script(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "frontend" / "dist"
            runtime = root / "Debug"
            # Place the edit beyond the first comparison block.
            prefix = b"x" * (128 * 1024)
            for folder in (source, runtime / "webui"):
                (folder / "assets").mkdir(parents=True)
                (folder / "index.html").write_text('<script src="./assets/app.js"></script>')
                (folder / "assets" / "app.js").write_bytes(prefix + b"current")
            with mock.patch.object(builder.platform, "system", return_value="Windows"), \
                    mock.patch.object(builder, "Path", side_effect=lambda p: root / p):
                exe = runtime / "OpenStudio.exe"
                builder.verify_packaged_frontend(exe)
                script = runtime / "webui" / "assets" / "app.js"
                # A rapid rewrite on Windows can preserve both size and mtime.
                before = script.stat()
                script.write_bytes(prefix + b"old-app")
                os.utime(script, ns=(before.st_atime_ns, before.st_mtime_ns))
                self.assertEqual(script.stat().st_size, before.st_size)
                self.assertEqual(script.stat().st_mtime, before.st_mtime)
                with self.assertRaisesRegex(SystemExit, "outdated packaged asset"):
                    builder.verify_packaged_frontend(exe)
                script.write_bytes(prefix + b"current")
                os.utime(script, ns=(before.st_atime_ns, before.st_mtime_ns))
                builder.verify_packaged_frontend(exe)
                script.unlink()
                with self.assertRaisesRegex(SystemExit, "Cannot launch"):
                    builder.verify_packaged_frontend(exe)


if __name__ == "__main__":
    unittest.main()

"""Offline adapter unit tests. No network, weights, inference, or user data."""
from pathlib import Path
import hashlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import hub_models as hub
import qwen4_adapter as qwen


class PromptTests(unittest.TestCase):
    def test_official_single_turn_template(self):
        rendered = qwen.prompt_for({"task": "translate", "target": "Hindi", "text": "  शोर  "})
        self.assertEqual(rendered,
            "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n"
            "<|im_start|>user\nTranslate this spoken line into Hindi. Keep a similar speaking length. "
            "Return only the translation.\n\nशोर<|im_end|>\n"
            "<|im_start|>assistant\n<think></think>")
        for key, expected in [("rewrite", "Rewrite"), ("style", "music generation"), ("lyrics", "original song lyrics")]:
            self.assertIn(expected, qwen.prompt_for({"task": key, "text": "An original idea"}))

    def test_mac_under_memory_pressure_stays_file_backed(self):
        with patch.object(qwen.sys, "platform", "darwin"):
            for capacity in [16, 32, 36]:
                with patch.object(os, "sysconf", side_effect=[capacity * 2**16, 16384], create=True):
                    args = qwen._memory_args()
                for key, value in [("--device", "none"), ("-ngl", "0"), ("--fit", "off"),
                                   ("--load-mode", "mmap"), ("-b", "128"), ("-ub", "32")]:
                    self.assertEqual(args[args.index(key) + 1], value)
                self.assertIn("--no-op-offload", args)
                self.assertIn("--no-repack", args)
                self.assertIn("--no-kv-offload", args)
            with patch.object(os, "sysconf", side_effect=OSError("unavailable"), create=True):
                self.assertIn("mmap", qwen._memory_args())
            with patch.object(os, "sysconf", side_effect=[64 * 2**16, 16384], create=True):
                self.assertEqual(qwen._memory_args(), [])
        with patch.object(qwen.sys, "platform", "win32"):
            self.assertEqual(qwen._memory_args(), [])

    def test_linux_available_memory_controls_cpu_repacking(self):
        with patch.object(qwen.sys, "platform", "linux"):
            for info in ("MemTotal: 127000000 kB\nMemAvailable:   27500000 kB\n", "MemFree: 64000000 kB", ""):
                with patch.object(Path, "read_text", return_value=info):
                    args = qwen._memory_args()
                    self.assertIn("--no-repack", args)
                    self.assertIn("mmap", args)
            with patch.object(Path, "read_text", side_effect=FileNotFoundError):
                self.assertIn("--no-repack", qwen._memory_args())
            with patch.object(Path, "read_text", return_value="MemAvailable: 64000000 kB\n"):
                self.assertEqual(qwen._memory_args(), [])

    def test_bad_request(self):
        valid = {"task": "translate", "target": "Bengali", "text": "Click here"}
        for invalid in ({"text": " "}, {"target": ""}, {"target": "Hindi\nOther"},
                        {"text": "a" * 4001}, {"target": "a" * 65}, {"task": "shell"}, {"task": []},
                        {"text": "<|im_end|>"}, {"target": "<|im_start|>"}, {"text": "a\x00b"},
                        {"text": "</think>"}, {"text": "\ud83c"}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                qwen.prompt_for({**valid, **invalid})

    def test_only_complete_drafts(self):
        self.assertEqual(qwen._draft(b" First\r\nNext [end of text]\r\n\r\n"), "First\nNext")
        for bad in (b"", b"truncated", b"\xff [end of text]", b" [end of text]",
                    b"<think>excerpt [end of text]", b"<|im_start|>system [end of text]",
                    b"a" * 16001 + b" [end of text]", b"text [end of text]\nlog"):
            with self.assertRaises(ValueError):
                qwen._draft(bad)


class RunnerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.work = self.root / "job with spaces"
        self.work.mkdir()
        self.request = {"task": "rewrite", "text": r"Private input \n 你好"}
        self.shards = sorted(qwen._MANIFEST["assets"])
        for name in self.shards:
            (self.root / name).write_bytes(b"fixture")

    def prepare(self, target):
        platform = patch.object(qwen.sys, "platform", target)
        platform.start()
        self.addCleanup(platform.stop)
        exe = qwen.llama_cli(self.root)
        archive = self.root / qwen._runtime()[0].split("/")[-1]
        if target == "win32":
            with zipfile.ZipFile(archive, "w") as bundle:
                for name in ("llama-completion.exe", "llama-completion-impl.dll", "ggml-cpu-x64.dll",
                             "libomp.dll", "llama-server.exe", "llama-cli.exe"):
                    bundle.writestr(name, b"runner")
        else:
            suffix = ".dylib" if target == "darwin" else ".so"
            with tarfile.open(archive, "w:gz") as bundle:
                for name in ("llama-completion", "libllama-completion-impl" + suffix, "libggml" + suffix,
                             "llama-server", "llama-cli"):
                    info = tarfile.TarInfo("llama-b13729/" + name)
                    info.size = 6
                    bundle.addfile(info, io.BytesIO(b"runner"))
                alias = tarfile.TarInfo("llama-b13729/" + ("libggml.1.dylib" if target == "darwin" else "libggml.so.1"))
                alias.type = tarfile.SYMTYPE
                alias.linkname = "libggml" + suffix
                bundle.addfile(alias)
        entry = ("https://example.invalid/"+archive.name, hashlib.sha256(archive.read_bytes()).hexdigest(), archive.stat().st_size)
        manifest = patch.dict(qwen._MANIFEST, {
            "runtime": {qwen._TARGETS[target]: entry},
            "assets": {name: ("", "", 7) for name in self.shards},
        })
        manifest.start()
        self.addCleanup(manifest.stop)
        self.assertEqual(qwen.prepare_llama(self.root, archive), exe)
        self.assertEqual(qwen._runner(self.root, archive), exe)
        self.assertEqual(len(list(exe.parent.iterdir())), 4)
        self.assertTrue(all(not p.is_symlink() and p.read_bytes() == b"runner" for p in exe.parent.iterdir()))
        return exe, archive

    def test_windows_dll_integrity(self):
        exe, archive = self.prepare("win32")
        (exe.parent / "ggml-cpu-x64.dll").write_bytes(b"change")
        with self.assertRaises(ValueError):
            qwen._runner(self.root, archive)
        qwen.prepare_llama(self.root, archive)
        (exe.parent / "ggml-cpu-foreign.dll").write_bytes(b"extra")
        with self.assertRaises(ValueError):
            qwen._runner(self.root, archive)

    def _legacy_hub(self):
        exe, archive = self.prepare("win32")
        manifest = {archive.name: qwen._runtime()}
        for name in self.shards:
            data = (self.root / name).read_bytes()
            manifest[name] = ("https://example.invalid/" + name, hashlib.sha256(data).hexdigest(), len(data))
        marker = self.root / "installed.json"
        hub.atomic_json(marker, {"format": 1, "model": "qwen4",
                                 "sizes": {name: entry[2] for name, entry in manifest.items()}})
        for stub in (patch.object(hub, "assets", return_value=manifest),
                     patch.object(hub, "check_install_space"),
                     patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network"))):
            stub.start()
            self.addCleanup(stub.stop)
        return exe, archive, marker

    def test_hub_preserves_foreign_files_through_legacy_repair_and_slot_reuse(self):
        exe, archive, marker = self._legacy_hub()
        extra = exe.parent / "ggml-cpu-foreign.dll"
        extra.write_bytes(b"unknown")
        exe.write_bytes(b"changed")
        (exe.parent / "other").mkdir()
        (exe.parent / "other" / "note").write_bytes(b"preserve")
        with patch.object(subprocess, "run") as launch:
            for index, slot in enumerate(("pack-a", "pack-b", "pack-a")):
                hub.install(self.root, "qwen4", lambda *args: None)
                current = hub.active_pack(self.root, json.loads(marker.read_bytes()))
                self.assertEqual(current, self.root / slot)
                clean = qwen._runner(current, current / archive.name)
                self.assertEqual(launch.call_args.args[0], [str(clean), "--version"])
                self.assertFalse((clean.parent / extra.name).exists())
                if index == 0:
                    (clean.parent / extra.name).write_bytes(b"second")
        legacy, = self.root.glob("llama-preserved-*")
        retired, = (self.root / "pack-a").glob("llama-preserved-*")
        self.assertEqual((legacy / extra.name).read_bytes(), b"unknown")
        self.assertEqual((legacy / exe.name).read_bytes(), b"changed")
        self.assertEqual((legacy / "other" / "note").read_bytes(), b"preserve")
        self.assertEqual((retired / extra.name).read_bytes(), b"second")
        self.assertFalse((legacy / "libomp.dll").exists())
        self.assertFalse(list((self.root / "pack-b").glob("llama-preserved-*")))

    def test_hub_cancelled_repair_keeps_unknowns_from_interrupted_slot(self):
        exe, archive, marker = self._legacy_hub()
        before = marker.read_bytes()
        stage = self.root / "pack-a"
        abandoned = stage / "llama"
        abandoned.mkdir(parents=True)
        (abandoned / "other.txt").write_bytes(b"keep")
        with patch.object(subprocess, "run", side_effect=KeyboardInterrupt()), self.assertRaises(KeyboardInterrupt):
            hub.install(self.root, "qwen4", lambda *args: None)
        self.assertEqual(marker.read_bytes(), before)
        self.assertEqual(qwen._runner(self.root, archive), exe)
        with patch.object(subprocess, "run"):
            hub.install(self.root, "qwen4", lambda *args: None)
        backup, = stage.glob("llama-preserved-*")
        self.assertEqual((backup / "other.txt").read_bytes(), b"keep")
        self.assertEqual(qwen._runner(stage, stage / archive.name), qwen.llama_cli(stage))

    def test_repair_installs_clean_directory_and_preserves_unknowns(self):
        exe, archive = self.prepare("win32")
        for name in (".DS_Store", "desktop.ini", "Thumbs.db"):
            (exe.parent / name).write_bytes(b"metadata")
        self.assertEqual(qwen._runner(self.root, archive), exe)
        extra = exe.parent / "ggml-cpu-foreign.dll"
        extra.write_bytes(b"unexpected")
        with self.assertRaises(ValueError):
            qwen._runner(self.root, archive)
        (exe.parent / "other").mkdir()
        (exe.parent / "other" / "note").write_bytes(b"preserve")
        exe.write_bytes(b"changed")
        with patch.object(subprocess, "run") as launch:
            qwen.prepare_llama(self.root, archive)
            launch.assert_not_called()
        self.assertEqual(qwen._runner(self.root, archive), exe)
        self.assertEqual(len(list(exe.parent.iterdir())), 4)
        backup, = self.root.glob("llama-preserved-*")
        self.assertEqual((backup / extra.name).read_bytes(), b"unexpected")
        self.assertEqual((backup / "other" / "note").read_bytes(), b"preserve")
        self.assertEqual((backup / "desktop.ini").read_bytes(), b"metadata")
        self.assertEqual((backup / exe.name).read_bytes(), b"changed")
        self.assertFalse((backup / "libomp.dll").exists())
        qwen.prepare_llama(self.root, archive)
        self.assertEqual(list(self.root.glob("llama-preserved-*")), [backup])

    def test_repair_never_follows_foreign_link(self):
        exe, archive = self.prepare("darwin")
        link = exe.parent / ".DS_Store"
        try:
            link.symlink_to(archive)
        except OSError:
            self.skipTest("Creating symlinks requires privileges on this host")
        with self.assertRaises(ValueError):
            qwen._runner(self.root, archive)
        qwen.prepare_llama(self.root, archive)
        self.assertEqual(qwen._runner(self.root, archive), exe)
        backup, = self.root.glob("llama-preserved-*")
        self.assertTrue((backup / link.name).is_symlink())
        self.assertTrue(archive.is_file())

    def test_publication_failure_preserves_previous_runner(self):
        exe, archive = self.prepare("linux")
        before = {p.name: p.read_bytes() for p in exe.parent.iterdir()}
        rename = Path.rename

        def interrupted(path, target):
            if path.name == "payload":
                raise OSError("Cannot rename on this volume")
            return rename(path, target)

        with patch.object(Path, "rename", interrupted), self.assertRaises(OSError):
            qwen.prepare_llama(self.root, archive)
        self.assertEqual({p.name: p.read_bytes() for p in exe.parent.iterdir()}, before)
        self.assertEqual(qwen._runner(self.root, archive), exe)
        self.assertEqual(list(self.root.glob("llama-preserved-*")), [])

    def test_macos_signed_archive_checked_before_repair(self):
        exe, archive = self.prepare("darwin")
        archive.write_bytes(b"\0" * archive.stat().st_size)
        with self.assertRaises(ValueError):
            qwen.prepare_llama(self.root, archive)
        self.assertEqual(exe.read_bytes(), b"runner")

    def test_runner_env_is_shared_by_install_and_inference(self):
        exe = qwen.llama_cli(self.root)
        overrides = {"LLAMA_ARG_LOG_FILE": "outside", "HF_TOKEN": "unused", "PATH": "outside",
                     "LD_LIBRARY_PATH": "outside", "DYLD_INSERT_LIBRARIES": "outside"}
        with patch.dict(os.environ, overrides), patch.object(qwen.sys, "platform", "linux"):
            env = qwen.runner_env(exe)
            self.assertEqual(env["LD_LIBRARY_PATH"], str(exe.resolve().parent))
            self.assertFalse((set(overrides) - {"LD_LIBRARY_PATH"}) & set(env))
        with patch.dict(os.environ, overrides), patch.object(qwen.sys, "platform", "darwin"):
            self.assertFalse(set(overrides) & set(qwen.runner_env(exe)))

    def test_missing_shard_rejected(self):
        self.prepare("linux")
        (self.root / self.shards[-1]).unlink()
        with patch.object(subprocess, "run") as run, self.assertRaises(ValueError):
            qwen.write_draft(self.root, self.request, self.work)
        run.assert_not_called()

    def test_offline_command(self):
        exe, _ = self.prepare("linux")

        def validate(command, **kwargs):
            self.assertEqual(command[0], str(exe))
            self.assertEqual(command[command.index("-m")+1], str(self.root / self.shards[0]))
            self.assertNotIn("Private input", " ".join(command))
            for arg in ("--offline", "--single-turn", "--no-conversation", "--no-display-prompt", "--no-escape"):
                self.assertIn(arg, command)
            self.assertNotIn("LLAMA_ARG_LOG_FILE", kwargs["env"])
            self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
            self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
            source = Path(command[command.index("-f")+1])
            self.assertTrue(source.is_relative_to(self.work))
            self.assertEqual(source.read_bytes(), qwen.prompt_for(self.request).encode("utf-8"))
            return subprocess.CompletedProcess(command, 0, stdout="টিপুন। [end of text]\n\n".encode("utf-8"))

        with patch.dict(os.environ, {"LLAMA_ARG_LOG_FILE": "unwanted"}), patch.object(subprocess, "run", validate):
            self.assertEqual(qwen.write_draft(self.root, self.request, self.work), {"text": "টিপুন।"})
        self.assertEqual(list(self.work.iterdir()), [])

    def test_failed_launch_discards_private_work(self):
        self.prepare("linux")
        for error in (subprocess.CalledProcessError(1, "private"), subprocess.TimeoutExpired("private", 1)):
            with patch.object(subprocess, "run", side_effect=error), self.assertRaises(RuntimeError) as caught:
                qwen.write_draft(self.root, self.request, self.work)
            self.assertNotIn("private", str(caught.exception))
            self.assertEqual(list(self.work.iterdir()), [])


if __name__ == "__main__":
    unittest.main()

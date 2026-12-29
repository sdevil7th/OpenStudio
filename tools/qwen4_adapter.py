"""Qwen4 text drafts via the pinned, offline llama.cpp completion program."""
import filecmp
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import uuid
import zipfile


_MANIFEST = json.loads(Path(__file__).with_name("qwen4-model.json").read_text(encoding="utf-8"))
_TARGETS = {"darwin": "macos-arm64", "linux": "ubuntu-x64", "win32": "win-cpu-x64"}
_METADATA = frozenset({".DS_Store", "desktop.ini", "Thumbs.db"})
_REPAIR = "The Qwen4 runner is missing or changed. Repair it in AI Tools Setup."
_LIBRARY = re.compile(
    r"(?:lib)?(?:ggml(?:-[a-z0-9-]+)?|llama(?:-common|-completion-impl)?|mtmd|omp)"
    r"(?:\.dll|(?:\.\d+)*\.dylib|\.so(?:\.\d+)*)"
)


def llama_cli(root: Path) -> Path:
    # b13729's llama-cli starts a server. llama-completion runs entirely in-process.
    return root / "llama" / ("llama-completion.exe" if sys.platform == "win32" else "llama-completion")


def _digest(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(block)
    return result.hexdigest()


def _runtime():
    return _MANIFEST["runtime"][_TARGETS[sys.platform]]


def _payload(stream, executable):
    """Read **only** the verified archive. No archive-controlled extraction paths."""
    def keep(name):
        return name in (executable, "LICENSE", "LICENSE-LLVM-OpenMP") or _LIBRARY.fullmatch(name)

    if sys.platform == "win32":
        with zipfile.ZipFile(stream) as bundle:
            for entry in bundle.infolist():
                if keep(entry.filename):
                    with bundle.open(entry) as data:
                        yield entry.filename, data
    else:
        with tarfile.open(fileobj=stream, mode="r:gz") as bundle:
            for entry in bundle:
                name = entry.name.rsplit("/", 1)[-1]
                if keep(name):
                    # Versioned .so and .dylib aliases refer to other entries.
                    # Materialize regular files instead of installing symlinks.
                    if not (entry.isfile() or entry.issym() or entry.islnk()):
                        raise ValueError(_REPAIR)
                    with bundle.extractfile(entry) as data:
                        yield name, data


def _runner(root, archive, stage=None):
    # Check against the bundled archive digest, not a mutable installation receipt.
    # A newly added backend DLL could be auto-loaded even if the main exe is intact.
    url, expected, size = _runtime()
    exe = llama_cli(root)
    directory = exe.parent
    if (archive != root / url.rsplit("/", 1)[1] or archive.is_symlink()
            or not archive.is_file() or archive.stat().st_size != size
            or directory.is_symlink() or directory.resolve() != root.resolve() / "llama"
            or (directory.exists() and not directory.is_dir())):
        raise ValueError(_REPAIR)

    names = set()
    with archive.open("rb") as stream:
        if _digest(stream) != expected:
            raise ValueError(_REPAIR)
        stream.seek(0)
        for name, data in _payload(stream, exe.name):
            if name in names:
                raise ValueError(_REPAIR)
            names.add(name)
            if stage is not None:
                with (stage / name).open("xb") as dest:
                    shutil.copyfileobj(data, dest)
            else:
                path = directory / name
                if path.is_symlink() or not path.is_file():
                    raise ValueError(_REPAIR)
                with path.open("rb") as installed:
                    if _digest(installed) != _digest(data):
                        raise ValueError(_REPAIR)
    if exe.name not in names or not any("llama-completion-impl" in n for n in names):
        raise ValueError(_REPAIR)
    if stage is None:
        # Explorer and Finder can add these non-loadable metadata files after setup.
        # Block every other undeclared entry, including extra backend libraries.
        for item in directory.iterdir():
            if item.is_symlink() or not item.is_file() or item.name not in names | _METADATA:
                raise ValueError(_REPAIR)
    return exe


def _publish_runner(stage: Path, directory: Path):
    """Replace the directory as a unit. Never merge foreign files into the new runtime."""
    if not directory.exists():
        stage.rename(directory)
        return

    # Keep the old directory outside any automatic cleanup until publication
    # succeeds. A failed rename restores the previous installation intact.
    previous = directory.with_name("llama-preserved-" + uuid.uuid4().hex)
    directory.rename(previous)
    try:
        stage.rename(directory)
    except BaseException:
        previous.rename(directory)
        raise
    _prune_runner_backup(previous, directory)


def retire_llama(root: Path, replacement: Path):
    """Retire the previous slot only after the Hub has published its replacement."""
    directory = llama_cli(root).parent
    if (directory.is_symlink() or not directory.is_dir()
            or directory.resolve() != root.resolve() / "llama"):
        return
    previous = directory.with_name("llama-preserved-" + uuid.uuid4().hex)
    directory.rename(previous)
    _prune_runner_backup(previous, llama_cli(replacement).parent)


def _prune_runner_backup(previous: Path, directory: Path):
    # Discard only byte-identical copies of verified files. Anything unknown,
    # modified, linked, or unreadable stays outside the runtime search path.
    try:
        for verified in directory.iterdir():
            if verified.name in _METADATA or verified.is_symlink() or not verified.is_file():
                continue
            old = previous / verified.name
            if (not old.is_symlink() and old.is_file()
                    and filecmp.cmp(old, verified, shallow=False)):
                old.unlink()
        if not any(previous.iterdir()):
            previous.rmdir()
    except OSError:
        # The clean runner is already installed. Preserve the remaining backup.
        pass


def prepare_llama(root: Path, archive: Path) -> Path:
    """Install only the local completion binary, its libraries and notices."""
    with tempfile.TemporaryDirectory(dir=root, prefix=".llama-") as scratch:
        stage = Path(scratch) / "payload"
        stage.mkdir(mode=0o700)
        exe = _runner(root, archive, stage)
        (stage / exe.name).chmod(0o700)
        _publish_runner(stage, exe.parent)
    return exe


def prompt_for(request: dict) -> str:
    """Render the official single-user template with enable_thinking=false.

    Qwen/Qwen4-35B-A3B, c93e56b88723, tokenizer-compat/chat_template.jinja.
    llama-completion tokenizes this literally with special-token parsing enabled.
    """
    if not isinstance(request, dict):
        raise ValueError("Invalid Qwen4 request.")
    task = request.get("task")
    text = request.get("text", "")
    target = request.get("target", "")
    if (not isinstance(text, str) or not text.strip() or len(text) > 4000
            or not isinstance(target, str) or len(target) > 64):
        raise ValueError("Enter a shorter instruction or cue.")
    if task == "translate" and not target.strip():
        raise ValueError("Choose a translation language.")
    instructions = {
        "translate": f"Translate this spoken line into {target.strip()}. Keep a similar speaking length. Return only the translation.",
        "rewrite": "Rewrite this line in simple, conversational language in its original language. Keep a similar length. Return only the line.",
        "lyrics": "Write original song lyrics based on the brief. Label sections [Verse] and [Chorus]. Return only lyrics.",
        "style": "Write a short music generation prompt describing genre, mood, tempo and instruments. Return only the prompt.",
    }
    if (not isinstance(task, str) or task not in instructions
            or re.search(r"<\||</?think>|\x00|[\ud800-\udfff]", text + target)
            or "\n" in target or "\r" in target):
        raise ValueError("Invalid Qwen4 task or control token.")
    return (
        "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n"
        f"<|im_start|>user\n{instructions[task]}\n\n{text.strip()}<|im_end|>\n"
        "<|im_start|>assistant\n<think></think>"
    )


def _draft(stdout: bytes) -> str:
    # tools/completion/completion.cpp emits this suffix on EOG only. Reject
    # incomplete generations (token/context limit) instead of silently truncating.
    try:
        output = stdout.decode("utf-8").replace("\r\n", "\n").rstrip()
    except UnicodeDecodeError:
        raise ValueError("Qwen4 returned invalid text. Please retry.") from None
    text, marker, remainder = output.rpartition(" [end of text]")
    text = text.strip()
    if (not marker or remainder or not text or len(text) > 16000
            or re.search(r"<\||</?think>|\x1b|\x00", text)):
        raise ValueError("No complete Qwen4 draft was returned. Try a shorter instruction.")
    return text


def _linux_available_memory():
    # Installed RAM can substantially overstate the budget on shared-memory
    # GPUs and when the model folder itself is backed by tmpfs.
    try:
        info = Path("/proc/meminfo").read_text(encoding="ascii")
        match = re.search(r"^MemAvailable:[ \t]+(\d+)[ \t]+kB$", info, re.MULTILINE)
        return int(match.group(1)) * 1024 if match else 0
    except (OSError, ValueError):
        return 0


def _memory_args():
    # If there isn't room for both shards plus 4 GiB of headroom, keep all
    # expert weights in a file-backed CPU mapping. Disable CPU repacking
    # because the repacked copy is anonymous memory. This permits paging; it
    # does not guarantee that every prompt will fit or generate quickly.
    if sys.platform == "linux":
        memory = _linux_available_memory()
    elif sys.platform == "darwin":
        try:
            memory = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
        except (AttributeError, OSError, ValueError):
            memory = 0
    else:
        return []
    model_bytes = sum(entry[2] for entry in _MANIFEST["assets"].values())
    if memory >= model_bytes + 4 * 1024**3:
        return []
    return [
        "--device", "none", "-ngl", "0", "--fit", "off", "--load-mode", "mmap",
        "--no-repack", "--no-op-offload", "--no-kv-offload", "-b", "128", "-ub", "32",
    ]


def runner_env(exe: Path) -> dict[str, str]:
    # Do not inherit credentials, server configuration or llama.cpp argument
    # overrides (including log files). The signed package has its own libraries.
    env = {key: os.environ[key] for key in (
        "SYSTEMROOT", "WINDIR", "USERPROFILE", "HOME", "LANG", "LC_ALL", "XDG_CACHE_HOME",
        "TEMP", "TMP", "TMPDIR", "APPDATA", "LOCALAPPDATA",
    ) if key in os.environ}
    if sys.platform == "linux":
        env["LD_LIBRARY_PATH"] = str(exe.resolve().parent)
    return env


def write_draft(root: Path, request: dict, work: Path) -> dict:
    prompt = prompt_for(request)
    if work.is_symlink() or not work.is_dir():
        raise ValueError("A private Qwen4 job folder is required.")
    root = root.resolve()
    archive = root / _runtime()[0].rsplit("/", 1)[1]
    exe = _runner(root, archive)
    shards = sorted(_MANIFEST["assets"])
    for name in shards:
        path = root / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size != _MANIFEST["assets"][name][2]:
            raise ValueError("Repair the Qwen4 model in AI Tools Setup.")

    # Close the file before launching the process so it can be read on Windows.
    with tempfile.TemporaryDirectory(dir=work.resolve(), prefix="qwen4-") as tmp:
        source = Path(tmp) / "prompt.txt"
        source.write_bytes(prompt.encode("utf-8"))
        source.chmod(0o600)
        command = [
            str(exe), "-m", str(root / shards[0]), "--offline", "--no-conversation",
            "--single-turn", "--simple-io", "--no-display-prompt", "--no-escape",
            "--no-warmup", "--no-perf", "--no-context-shift", "--color", "off",
            "-c", "8192", "-n", "1024", *_memory_args(), "-f", str(source),
        ]
        try:
            result = subprocess.run(
                command, cwd=exe.parent, env=runner_env(exe), stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=3600, check=True,
            )
        except subprocess.TimeoutExpired:
            raise RuntimeError("Qwen4 timed out. Try a shorter instruction.") from None
        except (OSError, subprocess.CalledProcessError):
            raise RuntimeError("Qwen4 could not run locally. Check available memory and AI Tools Setup.") from None
    return {"text": _draft(result.stdout)}

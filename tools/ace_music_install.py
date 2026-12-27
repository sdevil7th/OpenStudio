"""Install the official ACE Music CLI and the original Flash checkpoint.

Only explicit setup may use the network. The caller owns the setup process tree,
so termination also retires uv and its children. Completed files are immutable,
and an interrupted download is resumed and checked before publication.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import platform
import shutil
import stat
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, NamedTuple

if __package__:
    from . import ace_music_rocm as ryzen
else:
    import ace_music_rocm as ryzen

_KFD_NODES = Path("/sys/class/kfd/kfd/topology/nodes")
Progress = Callable[[str, float], None]
GIB = 1024**3
MARKER = ".openstudio-flash-v1.json"
VERSION = "0.3.0"
RUNTIME = "0e81a397bc1cb2fd2e04d92ba528b994cfdce7a43a4e1b5acd6e0193a5d5303d"
ENGINE_SHA = "12182802e29bc844e1718c1fd278e3cf97cc1ea903b1270ea75a7099b816e625"
REVISION = "24af681c6be59f85cca8213a898de2e0b854ea04"
HUB = f"https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/resolve/{REVISION}/"
WEIGHTS = {
    "LICENSE": (14145, "a1a67b8bb86ac2b13a203a5029acf119c79b72f6e7c8715d848d5fe1316a4f16"),
    "LICENSE-APACHE-2.0.txt": (11358, "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"),
    "README.md": (12464, "412cf5000017ae1e731eee94428d598c454703f3c3a7c5fd73aede232f69877e"),
    "config.json": (1304, "5b421ab6ad6abcdfa6ca82b9025d7fb8e2492f9b3cc0650544e4cea8ea639c6c"),
    "decoder/config.json": (144, "f1a440488800691f618fa7a8141dab9802a286f539e0a1ab6be0c885f36fd080"),
    "decoder/weights.safetensors": (724341928, "e36eb8810b8eb80ab82de01996c911a3633eeb4b7ddb0c54c7ca469219790d77"),
    "dit/config.json": (2580, "4a99c114858753c95bc1a11f5a5abcb3b5d3373dd9adbc8c4575ba08682979b4"),
    "dit/tokenizer/merges.txt": (3353259, "a9d356d7bdf1ef4949e3e748e95b8e10ad9d4e2e838eddc38a0a7b6b94d1db8d"),
    "dit/tokenizer/tokenizer.json": (12807982, "5f9e4d4901a92b997e463c1f46055088b6cca5ca61a6522d1b9f64c4bb81cb42"),
    "dit/tokenizer/tokenizer_config.json": (16709, "49e2b6e395f959f077f1e992b338919c0d4a9732fc6e613995e06557f843500c"),
    "dit/tokenizer/vocab.json": (6722759, "ce99b4cb2983d118806ce0a8b777a35b093e2000a503ebde25853284c9dfa003"),
    "dit/weights.safetensors": (5875962576, "338b34787ac0dd4b35310de62f6025bd0a1fd4a33e89daf0aa602cc2f1252db9"),
    "lm/chat_template.jinja": (7755, "273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80"),
    "lm/config.json": (2671, "fc4de93e15cbfeda620e3bc1d9d149005fab6d785988f68235aa57f03a7c9a45"),
    "lm/loop/config.json": (105, "f29204824559f53becbb0ac54f29e12ffcc2ea61339c6b63314dbffe9e66a4cf"),
    "lm/loop/weights.safetensors": (8397032, "c89242cc2f040dc5c845f7c200cc2eb699a5158362968727b1d09ee0beb42c75"),
    "lm/model.safetensors": (3896914424, "f0349b60748138c2fb4cfade8c14ef9bfb6cb42336664b50470fef64fd213f88"),
    "lm/preprocessor_config.json": (390, "27225450ac9c6529872ee1924fcb0962ff5634834f817040f444118116f4e516"),
    "lm/processor_config.json": (1192, "d601e2fe0de1bc11852de3aa843f01a1677ca84f4dc743916c9ce4b8d30fb384"),
    "lm/tokenizer.json": (26084173, "180dc437638af067d84fa6fc44cc14a0073785b6451684dd2a0c25115b4814e9"),
    "lm/tokenizer_config.json": (1167, "1c1b379d36cfe15f429377390bbd59f8668051231a5e1ffe0ea0ee32ca3f8937"),
}


class Binary(NamedTuple):
    asset: str
    size: int
    archive_sha: str
    member: str
    binary_sha: str


# GitHub release asset IDs and SHA-256 digests. Extract exactly one member.
# ACE-Music/ACE-Music-V1-Flash v0.3.0 and astral-sh/uv 0.13.12.
CLI = {
    "windows": Binary("889299834", 4743327, "3a5fdab74365707136ce64359c54d0b9c302ebceb84ea08fbcd95f92146ebc12",
                      "acemusic.exe", "900b76622091e334050fda9008978d1f22a31be84771a6c2e21b68ea03527967"),
    "linux": Binary("889299870", 5201555, "334787ca5a7a92bd1d1f32761aeeca03a9148ebb7f28498b1b86d8ffd5fa4899",
                    "acemusic", "f4340dd9e12b007abb6a98167ad290681b7738cef414c143620181c6d4d1c7b1"),
    "darwin": Binary("889300614", 4898964, "42950ee77f0559b39fddb3cfdf6944b9f76d157feb6385b30df16e827d1678cb",
                     "acemusic", "18b6667d4f335697accb6889ff2e6c06211327a00d55f2626186c84af03d9d7a"),
}
UV = {
    "windows": Binary("819508799", 15723714, "12c4aa5774d2924cbc8b9b7a6b351951f9dfc5d7f11995742ed558434114bd1d",
                      "uv.exe", "e7dda63e9ff3a853ccc9fab500cd76ee5d1d9b33565ffc51f0d29561c23e3be3"),
    "linux": Binary("819508815", 17324785, "0bc2e0afabc7791518b20545e54bc5dec8c401b4063ce4b5060133a73210f8ee",
                    "uv-x86_64-unknown-linux-gnu/uv", "c08c4ed6732dbf98df97084193c0bf37e377ffac7ea84be32e6ffd00e04c4b33"),
    "darwin": Binary("819508470", 14648604, "d905e1a64548255c3ed1235fc933e5f7d0d5b7351d2b458c715d47577fe1412c",
                     "uv-aarch64-apple-darwin/uv", "fb57fbc82951dbe55d3d2733ec4632fc3ce7988a546cc82b998841d56fb6c2ce"),
}


def _platform() -> str:
    system, arch = platform.system().lower(), platform.machine().lower()
    if ((system in ("windows", "linux") and arch in ("amd64", "x86_64"))
            or (system == "darwin" and arch in ("arm64", "aarch64"))):
        return system
    raise RuntimeError("Managed Flash needs 64-bit Windows or Linux on x86, or an Apple silicon Mac.")


def executable(root: Path) -> Path:
    return root / "bin" / CLI[_platform()].member


def _uv(root: Path) -> Path:
    return root / "runtime/tools" / Path(UV[_platform()].member).name


_FOLDERS = {
    "ACEMUSIC_RUNTIME_DIR": "runtime", "HOME": "home", "XDG_DATA_HOME": "data",
    "XDG_CONFIG_HOME": "config", "XDG_CACHE_HOME": "cache", "UV_CACHE_DIR": "cache/uv",
    "UV_PYTHON_INSTALL_DIR": "runtime/python", "HF_HOME": "cache/huggingface",
    "TORCH_HOME": "cache/torch", "NUMBA_CACHE_DIR": "cache/numba", "CUDA_CACHE_PATH": "cache/cuda",
    "PYTHONPYCACHEPREFIX": "cache/py", "VLLM_CACHE_ROOT": "cache/vllm",
    "TRITON_CACHE_DIR": "cache/triton", "TORCHINDUCTOR_CACHE_DIR": "cache/inductor",
    "TMP": "temp", "TEMP": "temp", "TMPDIR": "temp", "PIP_CACHE_DIR": "cache/pip",
}


def _environment(root: Path) -> dict[str, str]:
    # Do not inherit a different model host, activated Python or user-specified installer.
    excluded = ("ACEMUSIC_", "UV_", "PYTHON", "HF_", "PIP_", "CONDA_", "VIRTUAL_ENV", "VLLM_")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(excluded)}
    env.update({k: str(root / v) for k, v in _FOLDERS.items()})
    env.update(ACEMUSIC_UV=str(_uv(root)), ACEMUSIC_DECODER_HALF="0", ACEMUSIC_COMPILE="0",
               PYTHONNOUSERSITE="1", PYTHONUTF8="1", VLLM_NO_USAGE_STATS="1", DO_NOT_TRACK="1",
               HF_HUB_DISABLE_IMPLICIT_TOKEN="1", HF_HUB_DISABLE_TELEMETRY="1", UV_NO_CONFIG="1",
               UV_HTTP_TIMEOUT="180", UV_CONCURRENT_DOWNLOADS="4")
    return env


def service_environment(root: Path, backend: str | None = None) -> dict[str, str]:
    env = dict(_environment(root), HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", UV_OFFLINE="1")
    if (backend or _installed_backend(root)) == "rocm7.2":
        return ryzen.environment(env, _runtime_files(root, "rocm7.2")[1])
    return env


def service_config(root: Path) -> tuple[dict[str, str], tuple[str, ...]]:
    """Only a managed Ryzen installation can select the external executor."""
    backend = _installed_backend(root)
    env = service_environment(root, backend)
    if backend == "rocm7.2":
        # Driver access and free shared memory can change between launches.
        _probe_runtime(root, backend, env)
        return env, ryzen.SERVE_ARGS
    return env, ()


def _link(path: Path) -> bool:
    try:
        entry = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(entry.st_mode) or bool(getattr(entry, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _safe(root: Path, path: Path) -> None:
    if not root.is_absolute() or not root.name or ".." in root.parts:
        raise RuntimeError("Choose a dedicated local Flash folder.")
    cursor = path
    while True:
        if _link(cursor):
            raise RuntimeError("A link redirects part of the Flash installation. Choose a separate folder.")
        if cursor == root:
            break
        if cursor == cursor.parent:
            raise RuntimeError("Flash files must stay in the selected folder.")
        cursor = cursor.parent


def _digest(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(4 * 1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def _valid(path: Path, digest: str, size: int | None = None) -> bool:
    return path.is_file() and (size is None or path.stat().st_size == size) and _digest(path) == digest


@contextmanager
def _lock(root: Path):
    path = root / ".openstudio-flash.lock"
    _safe(root, path)
    with path.open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("Another Flash setup is running. Wait for it to finish.") from None
        yield


def _publish(path: Path, payload: bytes, *, program: bool = False) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temp = Path(output.name)
        output.write(payload)
        output.flush()
        os.fsync(output.fileno())
    try:
        if program:
            temp.chmod(0o700)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


class _SecureRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        host = urllib.parse.urlsplit(newurl)
        if host.scheme != "https" or host.username is not None:
            raise RuntimeError("Flash download redirected to an insecure location.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url: str, offset: int):
    request = urllib.request.Request(url, headers={"Accept": "application/octet-stream", "Accept-Encoding": "identity"})
    if offset:
        request.add_header("Range", f"bytes={offset}-")
    return urllib.request.build_opener(_SecureRedirect()).open(request, timeout=60)


def _space(root: Path, needed: int) -> None:
    required = needed + GIB
    if shutil.disk_usage(root).free < required:
        raise RuntimeError(f"Free at least {required / GIB:.1f} GiB on the selected Flash drive and retry.")


def _download(root: Path, url: str, path: Path, size: int, sha: str, notify: Callable[[int], None]) -> None:
    part = path.with_name(path.name + ".openstudio-part")
    _safe(root, path)
    _safe(root, part)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if part.exists() and (not part.is_file() or part.stat().st_nlink != 1):
        raise RuntimeError("The Flash download staging file is not private. Choose a different folder.")
    for attempt in range(3):
        offset = part.stat().st_size if part.exists() else 0
        if offset > size:
            part.unlink()
            offset = 0
        if offset == size:
            break
        _space(root, size - offset)
        try:
            with _open(url, offset) as reply:
                if reply.status == 200:
                    if offset:
                        _space(root, size)
                    offset = 0
                elif reply.status != 206 or reply.headers.get("Content-Range") != f"bytes {offset}-{size - 1}/{size}":
                    raise RuntimeError("The Flash download returned an invalid range. Retry setup.")
                if reply.headers.get("Content-Length") not in (None, str(size - offset)):
                    raise RuntimeError("The Flash download has an unexpected length. Retry setup.")
                with part.open("ab" if offset else "wb") as dst:
                    while offset < size:
                        block = reply.read(min(1024 * 1024, size - offset))
                        if not block:
                            raise EOFError
                        dst.write(block)
                        offset += len(block)
                        notify(offset)
                    if reply.read(1):
                        raise RuntimeError("Flash download exceeded its verified size.")
                    dst.flush()
                    os.fsync(dst.fileno())
            break
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError, EOFError):
            if attempt == 2:
                raise RuntimeError("Flash download interrupted. Check your network and retry to resume.") from None
            time.sleep(1 + attempt)
    if not _valid(part, sha, size):
        part.unlink(missing_ok=True)
        raise RuntimeError("Flash file verification failed. Retry to download a clean copy.")
    os.replace(part, path)


def _fetch(root: Path, path: Path, url: str, size: int, digest: str, progress: Progress,
           message: str, start: float, span: float) -> None:
    if _valid(path, digest, size):
        return
    last = -1.0

    def notify(amount: int) -> None:
        nonlocal last
        now = time.monotonic()
        if now - last >= 0.4 or amount == size:
            progress(message, start + span * amount / size)
            last = now

    _download(root, url, path, size, digest, notify)


def _binary(root: Path, target: Path, spec: Binary, repo: str) -> None:
    _safe(root, target)
    if _valid(target, spec.binary_sha):
        if not os.access(target, os.X_OK):
            target.chmod(0o700)
        return
    archive = root / "temp" / f"release-{spec.asset}"
    url = f"https://api.github.com/repos/{repo}/releases/assets/{spec.asset}"
    _download(root, url, archive, spec.size, spec.archive_sha, lambda _: None)
    # Never use extractall. Only the named regular executable is published.
    try:
        if spec.member.endswith(".exe"):
            with zipfile.ZipFile(archive) as src:
                data = src.read(spec.member)
        else:
            with tarfile.open(archive, "r:gz") as src:
                member = src.getmember(spec.member)
                if not member.isfile():
                    raise RuntimeError("Invalid Flash program archive.")
                data = src.extractfile(member).read()
        if hashlib.sha256(data).hexdigest() != spec.binary_sha:
            raise RuntimeError("Flash program verification failed. Retry setup.")
        _publish(target, data, program=True)
    finally:
        archive.unlink(missing_ok=True)


def _installed_backend(root: Path) -> str:
    # Only select a compiled-in layout. A marker cannot supply executable paths.
    marker = root / MARKER
    _safe(root, marker)
    if _platform() == "linux" and marker.is_file() and marker.stat().st_size <= 32768:
        data = json.loads(marker.read_bytes())
        if isinstance(data, dict) and data.get("runtime") == ryzen.RUNTIME:
            return "rocm7.2"
    return "default"


def _runtime_files(root: Path, backend: str | None = None) -> list[Path]:
    shared = (backend or _installed_backend(root)) == "rocm7.2"
    revision = ryzen.RUNTIME if shared else RUNTIME
    base = root / "runtime" / revision
    active = base / "active"
    _safe(root, active)
    if active.is_file():
        # The official CLI publishes a UUID subfolder after a runtime repair.
        if active.stat().st_size > 36:
            raise ValueError
        base = base / str(uuid.UUID(active.read_text(encoding="ascii")))
    ready = base / "ready"
    _safe(root, ready)
    if ready.stat().st_size != len(revision) or ready.read_text(encoding="ascii") != revision:
        raise ValueError
    venv = base / "venv"
    if _platform() == "windows":
        python = venv / "Scripts/python.exe"
        packages = venv / "Lib/site-packages"
    else:
        python = venv / "bin/python"
        packages, = (venv / "lib").glob("python3.*/site-packages")
    # uv-managed POSIX interpreters are symlinks into this runtime's python folder.
    _safe(root, python.parent)
    _safe(root, venv / "pyvenv.cfg")
    expected = root / "runtime/python" if shared else root / "runtime"
    _safe(root, expected)
    if not python.resolve(strict=True).is_relative_to(expected.resolve()):
        raise ValueError
    engine = packages / "acemusic/engine.py"
    _safe(root, engine)
    if shared:
        worker = engine.parent / ryzen.WORKER
        _safe(root, worker)
        if not _valid(worker, ryzen.WORKER_SHA):
            raise ValueError("Unverified Flash decoder placement")
        return [ready, python, venv / "pyvenv.cfg", worker, engine]
    return [ready, python, venv / "pyvenv.cfg", engine]


def _probe_ryzen(interpreter: Path, env: dict) -> None:
    # Staging releases the LM before the two audio workers run.
    minimum = sum(WEIGHTS[key][0] for key in ("dit/weights.safetensors", "decoder/weights.safetensors"))
    ryzen.probe(interpreter, env, minimum)


def _probe_runtime(root: Path, backend: str, env: dict) -> None:
    # v0.3.0 considers its own ready flag sufficient on repeat setup. Detect a
    # moved environment or unusable GPU before spending 10 GB on checkpoints.
    interpreter = _runtime_files(root, backend)[1]
    if backend == "rocm7.2":
        _probe_ryzen(interpreter, env)
        return
    check = (
        "import sys, pathlib; "
        "base = pathlib.Path(sys.base_prefix).resolve(); "
        "expected = pathlib.Path(sys.argv[1]).resolve(); "
        "base.is_relative_to(expected) or sys.exit(2); "
        "import acemusic.engine; "
    )
    if backend == "mlx":
        check += "import mlx.core as mx; mx.metal.is_available() or sys.exit(3)"
    else:
        check += "import torch, vllm; torch.cuda.is_available() or sys.exit(3)"
    try:
        result = subprocess.run(
            [str(interpreter), "-I", "-B", "-c", check, str(root / "runtime")], cwd=root, env=env,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("The Flash GPU check timed out. Close other AI jobs and retry.") from None
    if result.returncode == 2:
        raise RuntimeError("The Flash runtime has moved. Set up a new installation in a separate folder.")
    if result.returncode:
        raise RuntimeError("Flash could not load its Python runtime or GPU. Check the driver and retry setup.")


def _stamp(path: Path) -> list[int]:
    info = path.stat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError
    return [info.st_size, info.st_mtime_ns, info.st_ino]


def _snapshot(root: Path, backend: str | None = None) -> dict:
    backend = backend or _installed_backend(root)
    files = [executable(root), _uv(root), *_runtime_files(root, backend)]
    for name, (size, _) in WEIGHTS.items():
        path = root / "models" / name
        _safe(root, path)
        if path.stat().st_size != size:
            raise ValueError
        files.append(path)
    return {"version": VERSION, "snapshot": REVISION,
            **({"runtime": ryzen.RUNTIME} if backend == "rocm7.2" else {}),
            "files": {p.relative_to(root).as_posix(): _stamp(p) for p in files}}


def inspect_installation(root: Path) -> str:
    try:
        if not root.is_dir():
            return "missing"
        _safe(root, root)
        marker = root / MARKER
        _safe(root, marker)
        if not any((root / name).exists() for name in ("models", "runtime", "bin", MARKER, "temp")):
            return "missing"
        snapshot = _snapshot(root)
        if not marker.exists():
            return "available"
        if marker.stat().st_size <= 32768 and json.loads(marker.read_bytes()) == snapshot:
            return "installed"
    except (OSError, ValueError, RuntimeError, RecursionError):
        pass
    return "incomplete"


def _check_programs(root: Path, backend: str | None = None) -> None:
    system = _platform()
    for path, sha in ((executable(root), CLI[system].binary_sha), (_uv(root), UV[system].binary_sha),
                      (_runtime_files(root, backend)[-1], ENGINE_SHA)):
        _safe(root, path)
        if not _valid(path, sha):
            raise RuntimeError("Flash program files have changed. Run setup to verify or repair them.")


def verify_installation(root: Path) -> None:
    if inspect_installation(root) != "installed":
        raise RuntimeError("Flash setup is missing or has changed. Run setup to verify the installation.")
    try:
        _check_programs(root)
    except (OSError, ValueError):
        raise RuntimeError("Flash runtime verification failed. Run setup again.") from None


def _gfx1151() -> bool:
    """Match the one physical AMD device, independently of the CLI estimate."""
    targets = []
    try:
        for node in _KFD_NODES.iterdir():
            props = dict(line.split(maxsplit=1) for line in
                         (node / "properties").read_text(encoding="ascii").splitlines() if line.strip())
            target = int(props["gfx_target_version"])
            if target != 0 or int(props["drm_render_minor"]) > 0:
                targets.append((int(props["vendor_id"]), target))
    except (OSError, ValueError, KeyError):
        return False
    return targets == [(0x1002, 110501)]


def _hardware(root: Path, env: dict) -> str:
    try:
        result = subprocess.run([str(executable(root)), "hardware", "--json"], env=env, cwd=root,
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=45, check=True)
        report = json.loads(result.stdout)
        plan = report["recommended"]
        hardware = report["hardware"]
        gpus = hardware.get("gpus")
        # This only qualifies a machine for a real probe. Do not infer GPU
        # memory from total RAM or change the CLI's raw report.
        if (_platform() == "linux" and plan.get("runtime") == "rocm"
                and hardware.get("simulated") is False and hardware.get("os") == "linux"
                and hardware.get("arch") == "x86_64" and isinstance(gpus, list) and len(gpus) == 1
                and gpus[0].get("vendor") == "amd" and _gfx1151()):
            return "rocm7.2"
        if not hardware.get("simulated") and plan.get("supported") is True:
            backend = plan["runtime"]
            if backend == "vllm" and _platform() in ("windows", "linux"):
                # Both v0.3.0 NVIDIA dependency locks use CUDA 13. Older
                # drivers cannot load the shipped binaries. Missing version
                # information defers to the actual post-setup runtime probe.
                drivers = [str(gpu.get("driver", "")).split(".")[0] for gpu in report["hardware"].get("gpus", [])
                           if gpu.get("vendor") == "nvidia"]
                if drivers and all(d.isdecimal() and int(d) < 580 for d in drivers):
                    raise RuntimeError("Flash uses CUDA 13. Update the NVIDIA driver to version 580 or later.")
                return backend
            if backend == "mlx" and _platform() == "darwin":
                return backend
            if backend == "rocm" and _platform() == "linux":
                return backend
    except (KeyError, AttributeError, ValueError, TypeError, subprocess.SubprocessError, OSError):
        raise RuntimeError("Flash could not verify the GPU. Check the graphics driver and retry.") from None
    raise RuntimeError("Flash setup requires a supported NVIDIA GPU, Apple silicon or Linux with AMD ROCm.")


def _setup_runtime(root: Path, env: dict, progress: Progress) -> None:
    # Use the official client's embedded project and frozen dependency lock.
    # Keep output separate from the parent's JSON protocol and never return raw logs.
    # setup uses --precision on all hosts, including Apple silicon. The MLX
    # --bits argument belongs to serve. Never request a separate drafter.
    command = [str(executable(root)), "setup", "--model", "flash", "--models", str(root / "models"),
               "--precision", "bf16", "--source", "huggingface"]
    with subprocess.Popen(command, cwd=root, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
        while process.poll() is None:
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                progress("Preparing the official ACE Music runtime. This may take several minutes.", 0.1)
    if process.returncode:
        raise RuntimeError("ACE Music runtime setup failed. Check the GPU driver, free space and network, then retry.")


def _remaining(root: Path, path: Path, size: int) -> int:
    _safe(root, path)
    if path.is_file() and path.stat().st_size == size:
        return 0
    partial = path.with_name(path.name + ".openstudio-part")
    _safe(root, partial)
    offset = partial.stat().st_size if partial.is_file() else 0
    return size - offset if offset <= size else size


def _prepare_ryzen_worker(root: Path, worker: Path) -> None:
    """Keep the language model and DiT on ROCm, with the stereo decoder on CPU."""
    _safe(root, worker)
    if not _valid(worker, ryzen.ORIGINAL_SHA):
        raise RuntimeError("Unexpected Flash audio worker. Retry setup to verify its version.")
    data = worker.read_bytes().replace(ryzen.ORIGINAL_DECODER, ryzen.CPU_DECODER)
    if hashlib.sha256(data).hexdigest() != ryzen.WORKER_SHA:
        raise RuntimeError("Could not verify the CPU decoder setting. Retry Flash setup.")
    _publish(worker, data)


def _setup_ryzen(root: Path, env: dict, progress: Progress, missing_weights: int = 0) -> None:
    # Retry can follow a cancelled checkpoint download. Validate and reuse
    # the runtime in that case, without contacting package servers.
    try:
        _check_programs(root, "rocm7.2")
        progress("Checking the existing ROCm 7.2 installation", 0.05)
        _probe_runtime(root, "rocm7.2", service_environment(root, "rocm7.2"))
        return
    except ryzen.DeviceError:
        raise
    except (OSError, ValueError, RuntimeError):
        pass

    # Provision in a new private directory. A stale venv may contain links,
    # missing files or obsolete optional packages, so never install into it.
    base = root / "runtime" / ryzen.RUNTIME
    active = base / "active"
    source = root / "cache" / f"acemusic-{VERSION}.tar.gz"
    for path in (base, active, source):
        _safe(root, path)
    wheels = list(ryzen.wheels(source.parent))
    # Include unpacked packages even if an old ready marker was still here.
    unpack = 18 * GIB
    _space(root, missing_weights + unpack + sum(_remaining(root, path, size)
                                               for path, _, size, _ in wheels))
    base.mkdir(mode=0o700, exist_ok=True)
    progress("Verifying the ACE Music Python package", 0.06)
    if not _valid(source, ryzen.SOURCE_SHA, ryzen.SOURCE_BYTES):
        _download(root, ryzen.SOURCE, source, ryzen.SOURCE_BYTES, ryzen.SOURCE_SHA, lambda _: None)
    total = sum(size for _, _, size, _ in wheels)
    done = 0
    for path, url, size, digest in wheels:
        _fetch(root, path, url, size, digest, progress, "Downloading PyTorch and ROCm 7.2 for Flash",
               0.06 + 0.04 * done / total, 0.04 * size / total)
        done += size
    _space(root, missing_weights + unpack)
    slot = base / str(uuid.uuid4())
    slot.mkdir(mode=0o700)
    try:
        ryzen.provision(_uv(root), slot / "venv", source, env, progress)
        interpreter = slot / "venv/bin/python"
        engine = slot / "venv/lib/python3.12/site-packages/acemusic/engine.py"
        _safe(root, engine)
        if not _valid(engine, ENGINE_SHA):
            raise RuntimeError("Could not verify the ACE Music worker. Retry Flash setup.")
        _prepare_ryzen_worker(root, engine.parent / ryzen.WORKER)
        progress("Testing ROCm 7.2 and shared GPU memory", 0.15)
        _probe_ryzen(interpreter, ryzen.environment(env, interpreter))
        _publish(slot / "ready", ryzen.RUNTIME.encode("ascii"))
        _publish(active, slot.name.encode("ascii"))
    except BaseException:
        shutil.rmtree(slot, ignore_errors=True)
        raise


def _install(root: Path, progress: Progress) -> None:
    system = _platform()
    _safe(root, root)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with _lock(root):
        progress("Checking local Flash files", 0.0)
        for folder in {*_FOLDERS.values(), "bin", "models", "runtime/tools", "songs"}:
            path = root / folder
            _safe(root, path)
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
        marker = root / MARKER
        _safe(root, marker)
        _space(root, 64 * 1024 * 1024)
        _binary(root, executable(root), CLI[system], "ACE-Music/ACE-Music-V1-Flash")
        env = _environment(root)
        backend = _hardware(root, env)
        missing = sum(_remaining(root, root / "models" / name, size) for name, (size, _) in WEIGHTS.items())
        if backend != "rocm7.2":
            try:
                _runtime_files(root, backend)
            except (ValueError, OSError):
                missing += (20 if backend == "rocm" else 12) * GIB
        _space(root, missing)
        progress("Verifying the ACE Music installer", 0.04)
        _binary(root, _uv(root), UV[system], "astral-sh/uv")
        if backend == "rocm7.2":
            # Keep a verified pack usable after transient memory pressure.
            # The snapshot is replaced atomically and detects changed files.
            _setup_ryzen(root, env, progress, missing)
        else:
            marker.unlink(missing_ok=True)
            progress("Setting up the official ACE Music runtime", 0.1)
            _setup_runtime(root, env, progress)
        _check_programs(root, backend)
        if backend != "rocm7.2":
            progress("Checking the Flash runtime and GPU", 0.15)
            _probe_runtime(root, backend, service_environment(root, backend))
        total = sum(size for size, _ in WEIGHTS.values())
        done = 0
        for name, (size, sha) in WEIGHTS.items():
            target = root / "models" / name
            progress(f"Verifying {name}", 0.2 + 0.79 * done / total)
            _fetch(root, target, HUB + name, size, sha, progress, f"Downloading {name}",
                   0.2 + 0.79 * done / total, 0.79 * size / total)
            done += size
        _publish(marker, json.dumps(_snapshot(root, backend)).encode())
        progress("ACE Music V1 Flash is installed", 1.0)


def install(root: Path, progress: Progress) -> None:
    try:
        _install(root, progress)
    except (OSError, ValueError, KeyError, tarfile.TarError, zipfile.BadZipFile, subprocess.SubprocessError):
        raise RuntimeError("Could not prepare Flash. Check the drive, folder permissions and network, then retry.") from None

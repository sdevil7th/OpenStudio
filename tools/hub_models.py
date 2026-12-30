"""Install explicit, pinned Hub packs and run them offline in an owned worker."""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
MODELS = ("deformer", "yue2", "qwen4")
GIB = 1024**3


def atomic_json(file, data):
    with tempfile.TemporaryDirectory(dir=file.parent, prefix=".publish-") as temp:
        pending = Path(temp) / file.name
        pending.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf8")
        pending.replace(file)


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(4*1024**2), b""):
            digest.update(block)
    return digest.hexdigest()


def assets(model):
    if model == "deformer":
        import deformer_adapter as d
        name = "deformer_m.pt"
        size, checksum = d.CHECKPOINTS[name]
        return {"DeFormer.zip": (d.CODE_URL, d.CODE_SHA256, 259798),
                name: (f"https://huggingface.co/facebook/DeFormer/resolve/{d.MODEL_REVISION}/{name}", checksum, size)}
    if model == "yue2":
        from yue2_adapter import ASSETS
        return ASSETS
    if model != "qwen4":
        raise ValueError("Unknown Hub model.")
    config = json.loads((HERE / "qwen4-model.json").read_text())
    key = {"linux": "ubuntu-x64", "win32": "win-cpu-x64", "darwin": "macos-arm64"}.get(sys.platform)
    arch = platform.machine().lower()
    if not key or arch not in (("arm64", "aarch64") if sys.platform == "darwin" else ("amd64", "x86_64")):
        raise ValueError("Qwen4 requires Apple silicon on macOS or an x64 processor on Windows or Linux.")
    runner = config["runtime"][key]
    return {runner[0].split("/")[-1]: runner, **config["assets"]}


def checked_file(root, name):
    # Every relative path comes from the bundled manifest, never a project.
    path = root / name
    if (not path.resolve().is_relative_to(root.resolve()) or path.is_symlink()
            or any(part in ("..", ".") for part in Path(name).parts)):
        raise ValueError("Unexpected file in the managed model directory.")
    return path


def download(file, entry, advance):
    url, checksum, size = entry
    if file.is_file() and file.stat().st_size == size and sha(file) == checksum:
        advance(size)
        return
    file.parent.mkdir(parents=True, exist_ok=True)
    partial = file.with_name(file.name + ".part")
    if (partial.is_symlink() or file.is_symlink() or not url.startswith("https://") or
            (partial.exists() and (not partial.is_file() or partial.stat().st_nlink != 1))):
        raise ValueError("Unsafe model destination or source.")
    for attempt in range(5):
        n = partial.stat().st_size if partial.exists() else 0
        if n >= size:
            if n == size and sha(partial) == checksum:
                partial.replace(file)
                advance(size)
                return
            partial.unlink()
            n = 0
        headers = {"User-Agent": "OpenStudio/HubSetup", "Accept-Encoding": "identity"}
        if n:
            headers["Range"] = f"bytes={n}-"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=90) as response:
                if not response.geturl().startswith("https://"):
                    raise ValueError("Insecure download redirect.")
                if response.status == 200:
                    n = 0
                elif response.status != 206 or not response.headers.get("Content-Range", "").startswith(f"bytes {n}-"):
                    raise ValueError("Unexpected range from model host.")
                if not n:
                    partial.unlink(missing_ok=True)
                with partial.open("ab" if n else "xb") as handle:
                    while block := response.read(1024**2):
                        n += len(block)
                        if n > size:
                            raise ValueError("The download exceeds its pinned size.")
                        handle.write(block)
                        advance(n)
            if n == size:
                if sha(partial) != checksum:
                    partial.unlink()
                    raise ValueError(f"Checksum mismatch for {file.name}. Retry setup.")
                partial.replace(file)
                return
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError) as error:
            if attempt == 4:
                status = getattr(error, "code", None)
                suffix = f" (HTTP {status})" if status else ""
                raise RuntimeError(f"Could not download {file.name}{suffix}. Retry to resume.") from None
        time.sleep(2**attempt)
    raise RuntimeError(f"Incomplete download of {file.name}. Retry to resume.")


def python_exe(root):
    return root / ("env/Scripts/python.exe" if os.name == "nt" else "env/bin/python")


def ensure_python(root):
    python = python_exe(root)
    if (root/"env").is_symlink():
        raise ValueError("Unexpected environment folder link.")
    try:
        if python.is_file() and subprocess.run(
            [str(python), "-I", "-B", "-m", "pip", "--version"], timeout=60,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).returncode == 0:
            return python
    except (OSError, subprocess.TimeoutExpired):
        pass
    try:
        subprocess.run([sys.executable, "-I", "-B", "-m", "venv", str(root/"env")], check=True, timeout=300)
    except subprocess.SubprocessError:
        raise RuntimeError("Cannot create a private Python environment. Check Python venv and pip support.") from None
    return python


def torch_backend(model=None):
    if sys.platform == "darwin":
        return "metal"
    if sys.platform == "linux" and Path("/dev/kfd").exists():
        # The pinned torch 2.10 ROCm 7.1 build can terminate the process on
        # gfx1151 before even a tensor copy returns. Use AMD's separate
        # Ryzen builds for the two models, which have different torch pins.
        try:
            rocminfo = shutil.which("rocminfo") or "/opt/rocm/bin/rocminfo"
            devices = subprocess.run([rocminfo], capture_output=True, timeout=6)
            if devices.returncode or not re.search(rb"Name:\s+gfx[0-9a-f]+\b", devices.stdout):
                return "cpu"
            if re.search(rb"Name:\s+gfx1151\b", devices.stdout):
                # AMD publishes the Ryzen 7.2 wheels for CPython on x86-64.
                if (model in ("deformer", "yue2") and platform.machine().lower() in ("x86_64", "amd64")
                        and sys.version_info[:2] in ((3, 11), (3, 12), (3, 13))):
                    return "rocm7.2"
                return "cpu"
        except (OSError, subprocess.SubprocessError):
            return "cpu"
        return "rocm7.1"
    if shutil.which("nvidia-smi") or Path("/dev/nvidia0").exists():
        return "cu128"
    return "cpu"


def torch_packages(model, backend):
    if backend == "rocm7.2" and model == "yue2":
        # The official yue2-infer 0.1.6 requires torch==2.10.0. AMD's
        # local version satisfies that pin. YuE2 does not use torchaudio.
        return ["--find-links", "https://repo.radeon.com/rocm/manylinux/rocm-rel-7.2/",
                "torch==2.10.0+rocm7.2.0.lw.gitb6ee5fde",
                "triton==3.6.0+rocm7.2.0.gitba5c1517"]
    if backend == "rocm7.2" and model == "deformer":
        # AMD's Ryzen release, also used by the gfx1151 stem runtime.
        # PyTorch's generic ROCm 7.1 wheel enumerates this GPU but can crash
        # before a single tensor reaches it. Do not mix the two wheel sets.
        return ["--find-links", "https://repo.radeon.com/rocm/manylinux/rocm-rel-7.2/",
                "torch==2.9.1+rocm7.2.0.lw.git7e1940d4",
                "torchaudio==2.9.0+rocm7.2.0.gite3c6ee2b",
                "triton==3.5.1+rocm7.2.0.gita272dfa8"]
    # A plain 2.10.0 requirement also matches +rocm builds. During AMD
    # recovery pip must actually replace a wheel that can't load on this host.
    suffix = ""
    if backend == "cu128":
        # --index-url only affects downloads. A plain pin can leave an
        # installed CPU-only build in place after a driver change.
        suffix = "+cu128"
    elif (backend == "cpu" and sys.platform == "linux"
          and platform.machine().lower() in ("x86_64", "amd64")):
        suffix = "+cpu"
    packages = ["torch==2.10.0" + suffix]
    if model == "deformer":
        packages.append("torchaudio==2.10.0" + suffix)
    if backend != "metal":
        packages.extend(["--index-url", "https://download.pytorch.org/whl/" + backend])
    return packages


def provision(root, model, backend, report):
    if model == "qwen4":
        return
    report("Setting up a private Python environment")
    python = ensure_python(root)
    pip = [str(python), "-I", "-B", "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
           "--no-input", "--only-binary=:all:", "--cache-dir", str(root.parent.parent/"packages")]
    torch = torch_packages(model, backend)
    if backend == "rocm7.2":
        report("Installing AMD ROCm 7.2 for " + ("YuE2" if model == "yue2" else "DeFormer"))
    else:
        report("Installing PyTorch and audio libraries")
    try:
        subprocess.run([*pip, *torch], check=True)
    except subprocess.CalledProcessError:
        raise RuntimeError("PyTorch installation failed. Check available disk space, Python compatibility and access to the package server.") from None
    packages = ["numpy==2.2.6", "soundfile==0.13.1"]
    if model == "yue2":
        packages += ["transformers==4.57.6", "huggingface-hub==0.36.2", "safetensors==0.7.0",
                     "tiktoken==0.12.0", "accelerate==1.13.0"]
    try:
        subprocess.run([*pip, *packages], check=True)
        subprocess.run([str(python), "-I", "-B", "-m", "pip", "check"], check=True)
    except subprocess.CalledProcessError:
        raise RuntimeError("Could not install or verify the model libraries. Check your connection and retry setup.") from None


def setup_runtime(root, model, backend, report):
    provision(root, model, backend, report)
    if backend != "rocm7.2":
        return backend
    # rocminfo can enumerate an APU even when its runtime libraries are
    # missing. A failure to import torch also breaks CPU use of that wheel.
    # Check imports separately so a model/file error never triggers a reinstall.
    report("Checking AMD runtime libraries")
    imports = "import torch, torchaudio" if model == "deformer" else "import torch"
    try:
        subprocess.run([str(python_exe(root)), "-I", "-B", "-c", imports],
                       check=True, timeout=120, capture_output=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        report("AMD runtime could not load. Installing CPU support")
        provision(root, model, "cpu", report)
        return "cpu"
    return backend


def unpack_deformer(root):
    import deformer_adapter as d
    with zipfile.ZipFile(root/"DeFormer.zip") as z:
        for name in d._CODE:
            target = checked_file(root, "deformer/" + name)
            target.parent.mkdir(exist_ok=True, parents=True)
            with tempfile.TemporaryDirectory(dir=target.parent) as temp:
                pending = Path(temp) / target.name
                pending.write_bytes(z.read(f"DeFormer-{d.CODE_REVISION}/deformer/{name}"))
                pending.replace(target)


def check_install_space(root, manifest, reserve, report, copies=()):
    # A repair keeps the old file until its replacement passes verification.
    # Only hash existing files here when we need their space credit. The
    # download step rechecks every digest before reusing or publishing a file.
    required = sum(entry[2] for entry in manifest.values()) + reserve
    if shutil.disk_usage(root).free >= required:
        return
    report("Checking cached files and repair space")
    for name, (_, checksum, size) in manifest.items():
        path = checked_file(root, name)
        partial = path.with_name(path.name + ".part")
        if path.is_file() and path.stat().st_size == size and sha(path) == checksum:
            required -= size
        elif name not in copies and not partial.is_symlink() and partial.is_file() and partial.stat().st_nlink == 1:
            # A private partial will either resume or be replaced in place.
            required -= min(size, partial.stat().st_size)
        if shutil.disk_usage(root).free >= required:
            return
    # Round required space up and free space down so the amounts make sense
    # even if the shortfall is less than one tenth of a GiB.
    needed = ((required * 10 + GIB - 1) // GIB) / 10
    available = (shutil.disk_usage(root).free * 10 // GIB) / 10
    raise ValueError(f"Not enough free space. Setup needs {needed:.1f} GiB for this model "
                     f"and its runtime. {available:.1f} GiB available.")


# The native host holds a per-model interprocess lock for the entire setup
# or inference job. installed.json is the only commit point. Never move a
# completed venv: its launchers may contain absolute paths (also on Windows).
def active_pack(root, receipt):
    if receipt.get("format") == 1:
        return root
    slot = receipt.get("slot")
    if receipt.get("format") != 2 or slot not in ("pack-a", "pack-b"):
        raise ValueError("Repair this model in AI Tools Setup.")
    return checked_file(root, slot)


def _clear_runtime(pack, model):
    # prepare_llama replaces its entire directory and preserves foreign files.
    # Never recursively discard a Qwen4 runner, even in an interrupted slot.
    for directory in {"qwen4": (), "deformer": ("env", "deformer"), "yue2": ("env",)}[model]:
        path = checked_file(pack, directory)
        if path.is_dir():
            shutil.rmtree(path)


def _reuse_weights(active, stage, manifest):
    # download() verifies the digest even on a cache hit. It never writes to
    # a completed file in place. A damaged link is replaced via its .part.
    copies = {}
    for name, (_, checksum, size) in manifest.items():
        src = checked_file(active, name)
        dst = checked_file(stage, name)
        if not src.is_file() or src.stat().st_size != size or sha(src) != checksum:
            continue
        if dst.exists():
            if dst.samefile(src) or (dst.stat().st_size == size and sha(dst) == checksum):
                continue
            dst.unlink()
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            dst.hardlink_to(src)
        except OSError:
            # Reserve room for ALL copies and the new runtime first, e.g.
            # when the model library lives on an exFAT volume.
            copies[name] = (src, dst)
    return copies


def install(root, model, report):
    manifest = assets(model)
    if root.is_symlink():
        raise ValueError("Unexpected model folder link.")
    root.mkdir(parents=True,exist_ok=True)
    marker = checked_file(root, "installed.json")
    previous = {}
    if marker.is_file() and marker.stat().st_size <= 65536:
        try:
            previous = json.loads(marker.read_text(encoding="utf8"))
        except (UnicodeError, json.JSONDecodeError):
            pass
    if (not isinstance(previous, dict) or previous.get("model") != model
            or not (previous.get("format") == 1 or
                    (previous.get("format") == 2 and previous.get("slot") in ("pack-a", "pack-b")))):
        previous = {}
    active = active_pack(root, previous) if previous else root
    stage = checked_file(root, "pack-b" if active == root/"pack-a" else "pack-a")
    stage.mkdir(exist_ok=True)
    # A hard cancellation can leave an unfinished environment. Start with
    # a clean runtime, preserving resumable downloads and the active slot.
    _clear_runtime(stage, model)
    report("Checking reusable model files")
    copies = _reuse_weights(active, stage, manifest)
    backend = None if model == "qwen4" else torch_backend(model)
    reserve = 1 if backend is None else (7 if backend in ("metal", "cpu") else 22)
    check_install_space(stage, manifest, reserve * GIB, report, copies)
    try:
        for src, dst in copies.values():
            shutil.copyfile(src, dst)
        receipt = _prepare_pack(stage, model, manifest, backend, report)
        atomic_json(marker, dict(receipt, format=2, slot=stage.name))
    except BaseException:
        # Do not delete a slot if interrupted just after the atomic replace.
        try:
            if not marker.exists() or json.loads(marker.read_text(encoding="utf8")) == previous:
                _clear_runtime(stage, model)
                for _, dst in copies.values():
                    dst.unlink(missing_ok=True)
        except (OSError, ValueError):
            pass
        raise
    # Retire only the known model assets, never the pack root or a path
    # supplied by an old receipt. Failure here cannot undo publication.
    if previous:
        try:
            if model == "qwen4":
                from qwen4_adapter import retire_llama
                retire_llama(active, stage)
            else:
                _clear_runtime(active, model)
            for name in manifest:
                checked_file(active, name).unlink(missing_ok=True)
        except (OSError, ValueError):
            pass


def _prepare_pack(root, model, manifest, backend, report):
    total = sum(v[2] for v in manifest.values())
    backend = setup_runtime(root, model, backend, report)
    done = 0
    for name, entry in manifest.items():
        report("Downloading " + name, done/total)
        def advance(n):
            report(f"Downloading {name} · {(done+n)/1e9:.2f} of {total/1e9:.2f} GB", (done+n)/total)
        download(checked_file(root,name),entry,advance)
        done += entry[2]
    report("Verifying the local runner and model files",0.99)
    files = list(manifest)
    if model == "qwen4":
        from qwen4_adapter import prepare_llama, runner_env
        cli = prepare_llama(root, root/files[0])
        subprocess.run([str(cli), "--version"], cwd=cli.parent, env=runner_env(cli), check=True, timeout=40)
        files.extend(p.relative_to(root).as_posix() for p in cli.parent.iterdir() if p.is_file())
    elif model == "deformer":
        unpack_deformer(root)
        files.extend(p.relative_to(root).as_posix() for p in (root/"deformer").rglob("*.py"))
    receipt = {"model":model, "sizes":{name:(root/name).stat().st_size for name in files}}
    if model == "qwen4":
        receipt["runner"] = {name:sha(root/name) for name in files if name.startswith("llama/")}
    else:
        receipt.update(probe_runtime(root, model, backend, report))
        if backend == "cu128" and receipt["torchBackend"] != backend:
            raise RuntimeError("CUDA setup installed a different PyTorch build. Retry model setup.")
    return receipt


def probe_runtime(root, model, requested, report):
    cmd = [str(python_exe(root)), "-I", "-B", str(Path(__file__).resolve())]
    verified = subprocess.run([*cmd, "probe", model, str(root)], check=True, timeout=600,
                              stdout=subprocess.PIPE)
    backend = verified.stdout.decode("utf8").strip().rpartition("\n")[2]
    if not re.fullmatch(r"cpu|metal|cu[0-9]+|rocm[0-9]+\.[0-9]+", backend):
        raise ValueError("Cannot verify the installed PyTorch runtime.")
    details = {"torchBackend": backend, "gpuVerified": False}
    if backend == "cpu" or backend != requested:
        # An earlier venv can still contain a GPU build matching a plain
        # torch==2.10.0 requirement. Never probe a known-incompatible wheel.
        return details
    report("Testing a small calculation on the GPU", 0.99)
    # Isolate driver errors. A failed GPU check must not disable CPU
    # inference or turn an enumerated adapter into a verified GPU.
    try:
        test = subprocess.run([*cmd, "probe-gpu", model, str(root)], check=True,
                              capture_output=True, timeout=90)
        gpu = json.loads(test.stdout.strip().rpartition(b"\n")[2])
        if (isinstance(gpu, dict) and gpu.get("backend") == backend
                and isinstance(gpu.get("name"), str) and gpu["name"].strip()):
            return dict(details, gpuVerified=True, gpuName=gpu["name"].strip()[:160])
    except (OSError, subprocess.SubprocessError, ValueError):
        pass
    report("GPU check failed. Automatic processing will use CPU.", 0.99)
    return details


def runtime_backend(torch):
    hip = getattr(torch.version, "hip", None)
    if hip:
        major, minor, *_ = hip.split(".")
        return "rocm" + major + "." + minor
    if torch.version.cuda:
        return "cu" + "".join(torch.version.cuda.split(".")[:2])
    return "metal" if torch.backends.mps.is_available() else "cpu"


def verify_yue2_rocm(torch):
    """Exercise YuE2's BF16 kernels. A HIP device flag alone is insufficient."""
    # A constant query and key give uniform attention. The expected values
    # differ by head so a broken grouped-query mapping also fails this probe.
    with torch.inference_mode():
        values = torch.arange(1, 9, dtype=torch.bfloat16).view(1, 8, 1, 1)
        values = values.expand(1, 8, 16, 128).contiguous()
        expected = values.repeat_interleave(2, dim=1)
        q = torch.ones_like(expected, device="cuda")
        k = torch.ones_like(values, device="cuda")
        v = values.to("cuda")
        product = q.view(-1, 128) @ torch.eye(128, dtype=torch.bfloat16).to("cuda")
        output = torch.nn.functional.scaled_dot_product_attention(q, k, v, enable_gqa=True)
        if (product.device.type != "cuda" or output.device.type != "cuda"
                or not torch.equal(product.cpu(), torch.ones_like(product, device="cpu"))
                or not torch.equal(output.cpu(), expected)):
            raise RuntimeError("YuE2 GPU matrix or attention check failed.")


def verify_gpu(torch, model=None):
    """Test the actual inference route, including a round trip to the host."""
    backend = runtime_backend(torch)
    device = "mps" if backend == "metal" else "cuda"
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("The GPU is unavailable.")
    value = torch.tensor([1.0, -2.0], dtype=torch.float32).to(device)
    if value.device.type != device or (value * 2).cpu().tolist() != [2.0, -4.0]:
        raise RuntimeError("GPU arithmetic failed.")
    if model == "yue2" and backend == "rocm7.2":
        verify_yue2_rocm(torch)
    return {"backend":backend, "name": "Apple Metal" if device == "mps" else torch.cuda.get_device_name()}


def probe(root, model):
    import torch
    import soundfile
    if model=="deformer":
        import deformer_adapter as d
        import torchaudio
        d._upstream(root)
        d._verify_checkpoint(root/"deformer_m.pt")
    else:
        import yue2_adapter as y
        y._verify(root)
        y._pipeline_class(root/y.WHEEL)
    return runtime_backend(torch)


def automatic_cpu(model, receipt):
    if receipt.get("gpuVerified") is False:
        return True
    if sys.platform != "linux" or not Path("/dev/kfd").exists():
        return False
    # Older gfx1151 packs used an incompatible ROCm wheel. Only a
    # successful setup-time GPU probe opts such machines back in.
    detected = torch_backend(model)
    return detected == "cpu" or (detected == "rocm7.2" and
        (receipt.get("torchBackend") != detected or receipt.get("gpuVerified") is not True))


def run(root,model,request,work,report):
    current=json.loads((root/"installed.json").read_text())
    outputs = root.parent / "outputs"
    root = active_pack(root, current)
    if current.get("model")!=model or any(checked_file(root,n).stat().st_size!=s for n,(_,_,s) in assets(model).items()):
        raise ValueError("Repair this model in AI Tools Setup.")
    report("Loading the local model")
    if model=="qwen4":
        from qwen4_adapter import write_draft
        return write_draft(root,request,work)
    if request.get("device", "auto") == "auto" and automatic_cpu(model, current):
        request = dict(request, device="cpu")
        report("Using CPU for this model")
    if outputs.is_symlink():
        raise ValueError("Unexpected link in the model output directory.")
    outputs.mkdir(exist_ok=True)
    target = outputs / work.name
    if target.exists() or target.is_symlink():
        raise ValueError("This job already has output files.")
    # The host owns TMPDIR beside the packs and removes it even on a hard cancel.
    with tempfile.TemporaryDirectory(prefix="render-") as stage:
        destination = Path(stage) / "audio"
        destination.mkdir()
        if model=="yue2":
            import yue2_adapter
            path=destination/"YuE2.wav"
            metadata=yue2_adapter.render(root,request,path,progress=report)
            result={"files":{"song":str(path)},"metadata":metadata}
        else:
            import deformer_adapter
            device = request.get("device", "auto")
            if device not in ("auto", "cpu"):
                raise ValueError("Choose Automatic or CPU for DeFormer.")
            files=deformer_adapter.separate(request["filePath"],destination,root/"deformer_m.pt",
                device=device, stems=request["stems"],code_root=root,offset=request.get("offset",0),
                duration=request.get("duration"),progress=lambda fraction,msg:report(msg,fraction))
            result={"files":files}
        result["files"] = {key: str(target / Path(file).name) for key, file in result["files"].items()}
        destination.rename(target)
        return dict(result,published=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action", choices=("setup","run","probe","probe-gpu"))
    parser.add_argument("model",choices=MODELS)
    parser.add_argument("root",type=Path)
    parser.add_argument("workspace",type=Path,nargs="?")
    args=parser.parse_args()
    os.umask(0o077)
    for var in ("HF_TOKEN","HF_TOKEN_PATH","HUGGING_FACE_HUB_TOKEN","HF_STORED_TOKENS_PATH","HF_HUB_TOKEN"):
        os.environ.pop(var,None)
    os.environ.update(HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",HF_HUB_DISABLE_TELEMETRY="1",
                      USE_HUB_KERNELS="0",HF_HOME=str(args.root/"cache"),TORCH_HOME=str(args.root/"cache/torch"))
    if args.action=="probe":
        print(probe(args.root,args.model))
        return
    if args.action=="probe-gpu":
        import torch
        print(json.dumps(verify_gpu(torch, args.model)))
        return
    work=args.workspace
    last=0.0
    def report(stage,fraction=0.0):
        nonlocal last
        now=time.monotonic()
        if now-last<0.35 and 0<fraction<0.99:
            return
        last=now
        atomic_json(work/"progress.json",{"phase":stage,"fraction":fraction})
    try:
        request=json.loads((work/"request.json").read_text(encoding="utf8"))
        if args.action=="setup":
            if request.get("confirmed") is not True:
                raise ValueError("Confirm setup in AI Tools Setup first.")
            install(args.root,args.model,report)
            reply={"ready":True,"published":True}
        else:
            reply=run(args.root,args.model,request,work,report)
        atomic_json(work/"result.json",dict(reply,success=True,model=args.model))
    except Exception as exc:
        message=str(exc)
        if isinstance(exc,subprocess.SubprocessError):
            message="The local model process failed. Check available memory and the installed runtime."
        if "https://" in message or "hf_" in message:
            message="Model download failed. Check your connection and retry."
        atomic_json(work/"result.json",{"success":False,"error":message[:500]})
        sys.exit(1)


if __name__=="__main__":
    main()

"""ACE Music V1 Flash on Ryzen gfx1151, using the official external-Python interface.

The CLI's Linux estimate sees the display carve-out. Its automatic Linux AMD
installer pins a ROCm 10 vLLM wheel. Use the upstream Transformers LM and
PyTorch audio workers with the bundled ROCm 7.2 wheels.
"""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys
from urllib.parse import unquote


RUNTIME = "flash-0.3.0-gfx1151-rocm7.2-v3"
SOURCE = "https://codeload.github.com/ACE-Music/ACE-Music-V1-Flash/tar.gz/refs/tags/v0.3.0"
SOURCE_BYTES = 6229874
SOURCE_SHA = "a053fc178e121687ef1adaeacfc2b76776804a04a2b93202df2d1e5f37c0bd3a"
# The 0.3.0 CLI has one --audio-device for both models. Only adapt the
# verified copy in a new private environment. Never edit a shared uv inode.
WORKER = "backend/pytorch/worker.py"
ORIGINAL_SHA = "1115e40b2f33c3223c2806191f717a872e13a304a76cc497ad731937fbde4279"
WORKER_SHA = "411ca9ade8fe11ed9dd4d1d6bc8985a3ff9f98c847b8c1f98ccc05736d86cb9d"
ORIGINAL_DECODER = b'            decoder = AceMusicFlashAudioDecoder(args.decoder, device=device)'
CPU_DECODER = b'''            # OpenStudio gfx1151 adaptation. Keep the DiT on ROCm and decode
            # on the CPU to avoid MIOpen convolution search on this APU.
            log.info("OpenStudio gfx1151: final stereo decoder on CPU")
            decoder = AceMusicFlashAudioDecoder(args.decoder, device="cpu")'''
WHEELS = (
    ("https://download-r2.pytorch.org/whl/rocm7.2/torch-2.14.0%2Brocm7.2-cp312-cp312-manylinux_2_28_x86_64.whl",
     6224871252, "d67b42e31284894d24c27bfc3fd787fbfc0bef1ea6bd906db7cfa7d53d1ffe84"),
    ("https://download-r2.pytorch.org/whl/triton_rocm-3.8.0-cp312-cp312-linux_x86_64.whl",
     361609034, "6318e6faa21395632defa13c57fa84fce5c42a79c531159911f227e599422eba"),
)
PACKAGES = (
    "transformers==5.20.2", "safetensors==0.8.0", "py3langid==0.3.0",
    "numpy==2.4.6", "scipy==1.18.1", "pyyaml==6.0.4", "soundfile==0.14.0",
    "tinytag==2.3.2", "loguru==0.8.0", "setuptools==80.9.0", "wheel==0.45.1",
)
# ROCm uses PyTorch's cuda namespace. Explicit targets prevent CPU fallback.
SERVE_ARGS = ("--backend", "pytorch", "--lm-backend", "transformers",
              "--lm-device", "cuda", "--audio-device", "cuda")


def environment(base: dict, python: Path) -> dict:
    env = dict(base, ACEMUSIC_PYTHON=str(python), ACEMUSIC_AUTO_CONFIG="0",
               PYTHONSAFEPATH="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
               OMP_NUM_THREADS="12", MKL_NUM_THREADS="12", OPENBLAS_NUM_THREADS="1",
               MIOPEN_FIND_MODE="FAST")
    # Keep a developer's system HIP libraries and spoofed architecture out
    # of both the short probe and the long-running service.
    for key in ("LD_LIBRARY_PATH", "LD_PRELOAD", "HIP_PATH", "ROCM_HOME", "ROCM_PATH",
                "ROCBLAS_TENSILE_LIBPATH", "HIPBLASLT_TENSILE_LIBPATH"):
        env.pop(key, None)
    for key in list(env):
        if key.startswith("HSA_OVERRIDE_GFX_VERSION"):
            del env[key]
    return env


def wheels(cache: Path):
    for url, size, digest in WHEELS:
        yield cache / unquote(url.rsplit("/", 1)[-1]), url, size, digest


def provision(uv: Path, venv: Path, source: Path, env: dict, progress) -> None:
    """Install only inside the selected pack. No ambient uv configuration."""
    def run(phase, fraction, *args):
        progress(phase, fraction)
        with subprocess.Popen([str(uv), *map(str, args)], cwd=source.parent, env=env,
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as child:
            while child.poll() is None:
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    progress(phase, fraction)
        if child.returncode:
            raise RuntimeError(f"{phase} failed. Check space and network access, then retry Flash setup.")

    run("Preparing private Python for Flash", 0.105, "venv", "--no-project",
        "--managed-python", "--python", "3.12", venv)
    python = venv / "bin/python"
    if not python.resolve(strict=True).is_relative_to(Path(env["UV_PYTHON_INSTALL_DIR"]).resolve()):
        raise RuntimeError("Flash needs a private Python installation. Choose a new folder.")
    pip = ("pip", "install", "--python", python)
    run("Installing AMD ROCm 7.2 and PyTorch for Flash", 0.11, *pip, "--only-binary", ":all:",
        *(path for path, *_ in wheels(source.parent)), *PACKAGES)
    # The upstream 'pytorch' extra selects a different Torch distribution.
    # Install the verified executor without resolving that optional extra.
    run("Installing the ACE Music Transformers and audio workers", 0.12, *pip,
        "--offline", "--no-deps", "--no-build-isolation", "--reinstall-package", "acemusic", source)


def _available_ram() -> int | None:
    try:
        for line in Path("/proc/meminfo").read_text(encoding="ascii").splitlines():
            if line.startswith("MemAvailable:"):
                _, amount, unit = line.split()
                return int(amount) * 1024 if unit == "kB" else None
    except (OSError, ValueError):
        pass
    return None


def check_device(torch, minimum_bytes: int) -> int:
    """Return distinct exit codes for an incompatible install and transient pressure."""
    hip = getattr(torch.version, "hip", None) or ""
    if hip.split(".")[:2] != ["7", "2"] or not torch.cuda.is_available() or torch.cuda.device_count() != 1:
        return 3
    props = torch.cuda.get_device_properties(0)
    if props.gcnArchName.split(":")[0] != "gfx1151" or not torch.cuda.is_bf16_supported():
        return 3
    # The HIP pool aliases system RAM. Never add VRAM or host RAM to it.
    free, total = torch.cuda.mem_get_info(0)
    if total <= 0 or not 0 <= free <= total:
        return 3
    # GPU allocations share physical pages with other applications. HIP
    # can report a larger free pool than the kernel can actually provide.
    available = _available_ram()
    if free < minimum_bytes or (available is not None and available < minimum_bytes):
        return 4
    # Some driver/library combinations enumerate the card but fail on the
    # first BF16 kernel. Probe in this disposable process before the weights.
    a = torch.ones((128, 128), device="cuda:0", dtype=torch.bfloat16)
    value = a @ a
    torch.cuda.synchronize(0)
    return 0 if bool((value == 128).all().item()) else 3


class DeviceError(RuntimeError):
    """Reinstalling packages will not fix a busy or inaccessible GPU."""


class LowMemory(DeviceError):
    """Transient pressure is not a damaged pack."""


def probe(python: Path, env: dict, minimum_bytes: int) -> None:
    try:
        status = subprocess.run([str(python), "-I", "-B", str(Path(__file__).resolve()),
                                 str(Path(env["UV_PYTHON_INSTALL_DIR"]).resolve()), str(minimum_bytes)],
                                cwd=python.parent, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=180).returncode
    except subprocess.TimeoutExpired:
        raise DeviceError("Flash's ROCm test timed out. Close other GPU jobs and retry.") from None
    if status == 4:
        raise LowMemory("Too little shared GPU memory is free to load Flash audio weights. "
                        "Close other memory-heavy apps and retry.")
    if status == 3 or status < 0:
        raise DeviceError("Flash could not run its ROCm 7.2 test on gfx1151. Check the AMD driver "
                          "and GPU access, then retry.")
    if status:
        raise RuntimeError("Flash could not load its ROCm 7.2 runtime. Verify and repair Flash.")


if __name__ == "__main__":
    if not Path(sys.base_prefix).resolve().is_relative_to(Path(sys.argv[1])):
        sys.exit(2)
    import torch
    import acemusic.engine
    from acemusic.backend.pytorch import audio_decoder, dit, lm_transformers
    from transformers import Qwen3_5ForCausalLM, Qwen3_5TextConfig
    try:
        sys.exit(check_device(torch, int(sys.argv[2])))
    except torch.OutOfMemoryError:
        sys.exit(4)
    except (RuntimeError, OSError):
        sys.exit(3)

"""Offline, single-job YuE2 Original adapter. Only AI Tools Setup fetches ASSETS."""
from __future__ import annotations

import hashlib
import importlib
import importlib.util
import os
from pathlib import Path
import secrets
import sys
import time
import zipimport


# The official pure-Python inference wheel includes its licenses and notices.
# Do not install Hub modeling scripts, example songs, or an unpinned source checkout.
WHEEL = "yue2_infer-0.1.6-py3-none-any.whl"
MODEL_REVISION = "8f24312f187763b9854adeec87e437e2b03bbff1"
VAE_REVISION = "9a63959a7e34304bd31ef7bf9940ba03ee978c51"
ASSETS = {
    WHEEL: (
        "https://github.com/multimodal-art-projection/YuE/releases/download/yue2-v0.1.6/" + WHEEL,
        "129a015327a2eca530760ffd2163ccb8cb65f7e601715de1d9626a40c568e2e2", 77582,
    ),
}
for _repo, _revision, _files in (
    ("YuE2-3B", MODEL_REVISION, {
        "config.json": ("ad3477bbef890bf98ae196c1e4b44779494a6231c4ab66f32708eabadf265329", 959),
        "generation_config.json": ("ccc842772f029049fadf9b288393bcdd9f79271b361c0f1875ec1218e4ba5170", 204),
        "yue2_generation_config.json": ("203830cebde6e3644eb291925362990d198e66c3b6006cd11f1aaa21904bcc61", 466),
        "qwen.tiktoken": ("b2b1b8dfb5cc5f024bafc373121c6aba3f66f9a5a0269e243470a1de16a33186", 2561218),
        "weights_manifest.json": ("2296f82c29dcb11aeefde07e216403a32fc86c8f6da2ec15a70102abfd936a93", 179),
        "model.safetensors": ("1d55c42c1a9875c34f5d736e15078449992b044e807ce2a138e6cf289a1e59e9", 7261441640),
        "LICENSE": ("060985741d20e70613b4c189c7de106cabd3fb2109fbbfb6d705c9d619417dd0", 20309),
    }),
    ("YuE2-Vae", VAE_REVISION, {
        "config.json": ("f0191bb9694009956de44e0c361a6f1334760be4c8f848e599bde242a54a0970", 1378),
        "preprocessor_config.json": ("7e061108d581fa82b4c9c0070c7dd90f95211e8e97bf559c4c92d31a884199eb", 234),
        "weights_manifest.json": ("017d64a4d288217a43fcac3866a0e1d55f796fa891d4dfb6de0bd170ab750026", 178),
        "model.safetensors": ("807ce9d5149fa27c5ad3e6582058469852e908f6c5acc8c8aa338e7ab7751346", 530512720),
        "LICENSE": ("060985741d20e70613b4c189c7de106cabd3fb2109fbbfb6d705c9d619417dd0", 20309),
    }),
):
    for _name, (_digest, _length) in _files.items():
        ASSETS[f"{_repo}/{_name}"] = (
            f"https://huggingface.co/m-a-p/{_repo}/resolve/{_revision}/{_name}", _digest, _length,
        )


def _verify(root: Path) -> None:
    for name, (_, digest, size) in ASSETS.items():
        path = root / name
        if (path.is_symlink() or path.parent.is_symlink() or not path.is_file()
                or path.stat().st_size != size):
            raise ValueError(f"Missing or incomplete YuE2 file {name}. Reopen AI Tools Setup.")
        # The official pipeline hashes each large tensor against its manifest
        # before loading. Validate that manifest and the runtime before import.
        if not name.endswith(".safetensors") and hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"YuE2 file verification failed for {name}. Reopen AI Tools Setup.")
    for repo in ("YuE2-3B", "YuE2-Vae"):
        if (root / repo / "model.safetensors.index.json").exists():
            raise ValueError(f"Unexpected YuE2 shard index in {repo}. Reopen AI Tools Setup.")


def _pipeline_class(wheel: Path):
    # Give only this package a search path. No arbitrary code from the model
    # folders or from other local installations is eligible for import.
    if any(name == "yue2" or name.startswith("yue2.") for name in sys.modules):
        raise RuntimeError("Start a fresh YuE2 generation worker.")
    spec = zipimport.zipimporter(str(wheel)).find_spec("yue2")
    if spec is None or spec.loader is None:
        raise RuntimeError("The YuE2 runtime is incomplete. Reopen AI Tools Setup.")
    package = importlib.util.module_from_spec(spec)
    sys.modules["yue2"] = package
    spec.loader.exec_module(package)
    return importlib.import_module("yue2.pipeline").YuE2Pipeline


def _has_gpu_room(torch) -> bool:
    # The official pipeline reserves 2 GiB of the device's total memory. Leave
    # working space beyond the BF16 weights, including on a shared desktop.
    try:
        free, total = torch.cuda.mem_get_info()
        return min(free, total - 2 * 1024**3) >= 9 * 1024**3
    except (AttributeError, OSError, RuntimeError):
        return False


def _has_metal_room() -> bool:
    # Metal allocations share RAM with the DAW and the system. CPU can keep
    # the safetensors mapping file-backed on smaller Apple silicon machines.
    try:
        return os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") >= 24 * 1024**3
    except (AttributeError, OSError, ValueError):
        return False


def _device(torch, requested: str) -> tuple[str, str]:
    if requested not in ("auto", "cpu", "mps", "cuda", "rocm"):
        raise ValueError("Choose auto, CPU, MPS, CUDA or ROCm.")
    if requested == "cpu":
        return "cpu", "cpu"
    gpu = "rocm" if getattr(torch.version, "hip", None) else "cuda"
    if (requested in ("auto", gpu) and torch.cuda.is_available()
            and torch.cuda.is_bf16_supported()
            and (requested != "auto" or _has_gpu_room(torch))):
        return "cuda", gpu  # ROCm uses PyTorch's CUDA device API.
    mps = getattr(torch.backends, "mps", None)
    if (requested in ("auto", "mps") and mps and mps.is_available()
            and mps.is_macos_or_newer(14, 0)
            and (requested != "auto" or _has_metal_room())):
        return "mps", "mps"
    if requested != "auto":
        raise ValueError(f"YuE2 requires BF16 support on the selected {requested.upper()} device.")
    return "cpu", "cpu"


def _decoder_backend(torch, backend: str) -> str:
    """Only split the stages on the Linux APU/runtime we have measured."""
    if (backend != "rocm" or sys.platform != "linux"
            or str(torch.version.hip).split(".")[:2] != ["7", "2"]):
        return backend
    try:
        props = torch.cuda.get_device_properties(torch.cuda.current_device())
        arch = props.gcnArchName.split(":", 1)[0]
    except (AttributeError, OSError, RuntimeError):
        return backend
    return "cpu" if arch == "gfx1151" else backend


def _request(request: dict) -> tuple[dict, int]:
    style = request.get("style", request.get("prompt", ""))
    lyrics = request.get("lyrics", "")
    abc = request.get("abc")
    if not isinstance(style, str) or not style.strip():
        raise ValueError("Describe the musical style for YuE2.")
    if not isinstance(lyrics, str) or (abc is not None and not isinstance(abc, str)):
        raise ValueError("YuE2 lyrics and ABC notation must be text.")
    if abc is not None and not abc.strip():
        abc = None
    plan = request.get("plan", request.get("cot", "full"))
    if plan not in ("full", "melody", "off") or (abc and plan == "off"):
        raise ValueError("Use the full or melody plan to supply ABC notation.")
    seed = request.get("seed")
    if seed is None or (type(seed) is int and seed == -1):
        seed = secrets.randbits(31)
    if type(seed) is not int or not 0 <= seed < 2**63:
        raise ValueError("YuE2 needs a nonnegative integer seed or -1 for a random seed.")
    cap = request.get("maxTokens", 9000)
    if type(cap) is not int or not 1 <= cap <= 9000:
        raise ValueError("YuE2 supports between 1 and 9000 music tokens.")
    return dict(style=style.strip(), lyrics=lyrics, abc=abc, cot=plan, seed=seed), cap


def _token_progress(report, stage):
    # Song length is decided by the model. Show actual work rather than
    # assuming every run reaches its token ceiling.
    count = 0
    last = 0.0

    def on_token(_phase, _token):
        nonlocal count, last
        count += 1
        now = time.monotonic()
        if count == 1 or now - last >= 1:
            report(f"{stage} · {count:,} " + ("token" if count == 1 else "tokens"))
            last = now

    return on_token


def _generate(pipeline, root, device, backend, decoder, fields, cap, report):
    def open_pipeline(target):
        # Direct constructor only. Both stages verify the same local files.
        return pipeline(root / "YuE2-3B", root / "YuE2-Vae", device=target,
                        backend="torch-eager", progress=False, verify_hashes=True, vae_core_frames=512)

    with open_pipeline(device) as pipe:
        report("Reading ABC notation" if fields["abc"] else "Preparing the song")
        plan = pipe.plan(**fields, on_token=_token_progress(report, "Planning the score"))
        report("Generating music")
        semantic = pipe.generate_semantic(plan, sampling={"max_tokens": cap, "min_tokens": min(200, cap)},
                                          on_token=_token_progress(report, "Generating music"))
        report("Synthesizing the arrangement")
        latents = pipe.synthesize(semantic)
        if decoder == backend:
            report("Decoding stereo audio")
            return pipe.decode(latents), plan.truncated, semantic.truncated

    # YuE2 returns host float32 latents. Close the ROCm model and release its
    # GPU cache before opening the CPU decoder. No intermediate file, second
    # score or re-sampling is necessary. The runner loads weights lazily.
    report("Decoding stereo audio · CPU")
    with open_pipeline("cpu") as cpu:
        return cpu.decode(latents), plan.truncated, semantic.truncated


def render(root, request, output, progress=None) -> dict:
    """Generate one local stereo WAV. Run each request in its own process."""
    root, output = Path(root).resolve(), Path(output)
    if output.suffix.lower() != ".wav" or output.exists():
        raise ValueError("Choose a new WAV file for the YuE2 recording.")
    fields, cap = _request(request)
    report = progress or (lambda stage: None)
    report("Checking local YuE2 files")
    _verify(root)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    import numpy as np
    import soundfile as sf
    import torch

    device, backend = _device(torch, request.get("device", "auto"))
    decoder = _decoder_backend(torch, backend)
    pipeline = _pipeline_class(root / WHEEL)
    device_name = {"rocm": "AMD ROCm", "cuda": "NVIDIA CUDA", "mps": "Apple Metal", "cpu": "CPU"}[backend]
    report(f"Verifying YuE2 weights · {device_name}")
    audio, score_truncated, music_truncated = _generate(
        pipeline, root, device, backend, decoder, fields, cap, report)
    if (audio.ndim != 2 or audio.shape[1] != 2 or len(audio) == 0
            or not np.isfinite(audio).all() or not np.any(audio)):
        raise RuntimeError("YuE2 produced empty or invalid stereo audio.")
    report("Writing the WAV file")
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("xb") as stream:
        try:
            sf.write(stream, audio, 48000, subtype="FLOAT", format="WAV")
        except Exception:
            stream.close()
            output.unlink(missing_ok=True)
            raise
    return {
        "sampleRate": 48000, "channels": 2, "frames": len(audio), "duration": len(audio) / 48000,
        "seed": fields["seed"], "device": backend, "decoderDevice": decoder,
        "truncated": bool(score_truncated or music_truncated),
        "abcTruncated": bool(score_truncated), "semanticTruncated": bool(music_truncated),
    }

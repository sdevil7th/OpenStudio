"""Download supported Hub models or convert an existing local SA3 snapshot.

Setup only; inference stays offline. The host publishes staging only after validation.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import gc
from functools import partial
import runpy
import shutil
import subprocess
import sys
import time
import urllib.request

from diffusers_audio_pipeline import DiffusersAudioSession, STABLE_MODEL, MINIMAX_MODEL

# This pins only the standalone converter, independently of the inference wheel.
DIFFUSERS_REVISION = "7643c4826609c47755e3da0e5b768e8070468f49"
CONVERTER_SHA256 = "ee782fa2dfacc637251d00add7cee93f6c3aafcbed6abf111ff209947d98267f"
HUB_MODELS = {
    STABLE_MODEL: ("stabilityai/stable-audio-3-medium", "27b5a21b791b1b033d193a9e1e3ce78493f102f9",
                   ["model.safetensors", "model_config.json", "t5gemma-b-b-ul2/*", "LICENSE*", "NOTICE"]),
    MINIMAX_MODEL: ("MiniMaxAI/MiniMax-Music3", "fbdf52fbaaca799592917417eb05f1899f1255ec",
                    ["modular_model_index.json", "condition_encoder/*", "language_model/*",
                     "rvq_depth_decoder/*", "scheduler/*", "tokenizer/*", "transformer/*", "vocoder/*", "LICENSE"]),
}


def verify_windows_runtime(backend):
    from ai_layerwise_storage import validate_windows_audio_release
    validate_windows_audio_release()
    import torch
    import torchaudio
    import soundfile
    import psutil
    from transformers import AutoModelForCausalLM, Qwen3Config, T5GemmaEncoderModel
    from diffusers import (AutoencoderSAME, FlowMatchEulerDiscreteScheduler,
                           StableAudio3DiTModel, StableAudio3DurationEmbedder)
    from diffusers import (StableAudio3Pipeline, StableAudio3InpaintPipeline,
                           StableAudio3AudioToAudioPipeline, MiniMaxMusic3ModularPipeline)
    from diffusers.hooks.layerwise_casting import DEFAULT_SKIP_MODULES_PATTERN

    expected = "2.10.0+" + backend
    if torch.__version__ != expected or torchaudio.__version__ != expected:
        raise ValueError(f"Expected matching PyTorch and torchaudio {expected} wheels.")
    hub_progress_class()
    print("OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1", flush=True)


def report_progress(stage: str, completed: int = 0, total: int = 0, cached: int = 0):
    print("OPENSTUDIO_SETUP_PROGRESS " + json.dumps({
        "stage": stage, "bytesDownloaded": completed, "bytesTotal": total, "bytesCached": cached,
    }), flush=True)


def hub_progress_class(total_bytes: int = 0, cached_bytes: int = 0):
    from huggingface_hub.utils import tqdm
    from tqdm.auto import tqdm as base_tqdm

    class SetupProgress(tqdm):
        def __init__(self, *args, **kwargs):
            self.setup_name = kwargs.pop("name", "")
            self.last_report = 0.0
            # This is app telemetry, not terminal output. Pipe/TTY detection and
            # HF_HUB_DISABLE_PROGRESS_BARS must not silence setup progress.
            kwargs["disable"] = False
            base_tqdm.__init__(self, *args, **kwargs)

        def display(self, *args, **kwargs):
            # Hub aggregates newly reconstructed files, including partial
            # resumes. Add complete cached files to the fixed preflight total.
            now = time.monotonic()
            if self.setup_name == "huggingface_hub.snapshot_download" and now - self.last_report >= 0.5:
                self.last_report = now
                total = total_bytes or int(self.total or 0)
                completed = min(total, cached_bytes + int(self.n)) if total else 0
                report_progress("Downloading model files", completed, total, cached_bytes)

    return SetupProgress


def prepare_original_weights(destination: Path):
    if sys.platform != "win32":
        return
    import torch
    if torch.cuda.is_available() and torch.cuda.is_bf16_supported() and not getattr(torch.version, "hip", None):
        from ai_model_variants import prepare_minimax_original
        report_progress("Preparing MiniMax Original audio weights for direct loading")
        try:
            if not prepare_minimax_original(destination):
                print("Keeping existing MiniMax weight layout.", flush=True)
        except (OSError, ValueError, RuntimeError) as exc:
            print(f"Optional preparation skipped ({type(exc).__name__}). Standard loading remains available.", flush=True)


def download(model_id: str, destination: Path, cache: Path, *, check_access: bool = False, validate_load: bool = True):
    from huggingface_hub import hf_hub_download, snapshot_download

    repo, revision, patterns = HUB_MODELS[model_id]
    if destination.exists():
        raise ValueError("Download requires a new staging directory.")
    # Probe a small required file before transferring multi-gigabyte weights.
    # Hub uses the one-run HF_TOKEN or an existing Hugging Face login.
    probe = "model_config.json" if model_id == STABLE_MODEL else "modular_model_index.json"
    report_progress("Checking Hugging Face access")
    hf_hub_download(repo, probe, revision=revision, cache_dir=str(cache / "hub"))
    if check_access:
        print("Hugging Face model access verified.", flush=True)
        return
    report_progress("Checking download size and cached files")
    plan = snapshot_download(repo, revision=revision, allow_patterns=patterns,
                             cache_dir=str(cache / "hub"), dry_run=True)
    if not plan:
        raise RuntimeError("Hugging Face returned no files for the selected model.")
    total_bytes = sum(item.file_size for item in plan)
    cached_bytes = sum(item.file_size for item in plan if not item.will_download)
    print(f"Downloading {repo} from Hugging Face. Completed files are reused on retry.", flush=True)
    report_progress("Downloading model files", cached_bytes, total_bytes, cached_bytes)
    source = Path(snapshot_download(repo, revision=revision, allow_patterns=patterns,
                                   cache_dir=str(cache / "hub"), tqdm_class=hub_progress_class(total_bytes, cached_bytes)))
    # Never give the converter the access token; no credentials are saved by this helper.
    os.environ.pop("HF_TOKEN", None)
    if model_id == STABLE_MODEL:
        prepare(source, destination, cache, validate_load=validate_load)
    else:
        report_progress("Preparing downloaded model files")
        destination.mkdir(parents=True)
        # A Hub snapshot may also contain files cached by a previous version.
        # Copy only our selected components, never legacy duplicate weights.
        for pattern in patterns:
            name = pattern.removesuffix("/*")
            item = source / name
            if item.is_dir():
                shutil.copytree(item, destination / name)
            elif item.is_file():
                shutil.copy2(item, destination / name)
        report_progress("Checking model can load")
        if validate_load:
            prepare_original_weights(destination)
            DiffusersAudioSession(destination, MINIMAX_MODEL, request_duration=5, request_prompt_tokens=39).close()
        print("Downloaded Diffusers snapshot loaded successfully.", flush=True)


def prepare(source: Path, destination: Path, cache: Path, *, validate_load: bool = True):
    if not validate_load:
        _convert(source, destination, cache)
        return
    # CPU allocators can retain several GiB after the converter returns. Drop
    # its entire address space before deciding whether the model fits. This
    # child inherits the native worker's cancellation process group / Job.
    env = {k: v for k, v in os.environ.items() if k not in (
        "HF_TOKEN", "HF_TOKEN_PATH", "HUGGING_FACE_HUB_TOKEN", "HF_STORED_TOKENS_PATH")}
    converted = subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()),
                                "--stage-stable", str(source), "--destination", str(destination),
                                "--cache", str(cache)], env=env, stdin=subprocess.DEVNULL)
    if converted.returncode:
        # Keep the original diagnostic from the converter on the shared pipe.
        raise SystemExit(1)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    report_progress("Checking model can load")
    DiffusersAudioSession(destination, STABLE_MODEL).close()
    print("Converted Diffusers snapshot loaded successfully; source unchanged.", flush=True)


def _convert(source: Path, destination: Path, cache: Path):
    report_progress("Converting Stable Audio model")
    source, destination = source.resolve(), destination.resolve()
    if source == destination or source in destination.parents or destination.exists():
        raise ValueError("Conversion requires a new staging directory outside the original snapshot.")
    required = ["model.safetensors", "model_config.json", "t5gemma-b-b-ul2/config.json",
                "t5gemma-b-b-ul2/model.safetensors", "t5gemma-b-b-ul2/tokenizer.model"]
    missing = [name for name in required if not (source / name).is_file()]
    if missing:
        raise ValueError("Original snapshot is incomplete: " + ", ".join(missing))
    url = f"https://raw.githubusercontent.com/huggingface/diffusers/{DIFFUSERS_REVISION}/scripts/convert_stable_audio_3_to_diffusers.py"
    cache.mkdir(parents=True, exist_ok=True)
    converter = cache / f"convert_stable_audio_3_{DIFFUSERS_REVISION}.py"
    data = converter.read_bytes() if converter.is_file() else urllib.request.urlopen(url, timeout=60).read()
    if hashlib.sha256(data).hexdigest() != CONVERTER_SHA256:
        raise RuntimeError("Official converter checksum mismatch; setup stopped.")
    if not converter.is_file():
        converter.write_bytes(data)
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    namespace = runpy.run_path(str(converter))
    if sys.platform == "win32":
        # Large copy-on-write mappings can crash torch_cpu.dll on Windows
        # before Python can raise an error. Use safetensors' supported reader
        # for this converter only; keep the verified upstream script intact.
        globals_ = namespace["convert"].__globals__
        globals_["load_file"] = partial(globals_["load_file"], backend="pread")
    namespace["convert"](argparse.Namespace(checkpoint_path=str(source / "model.safetensors"),
        model_config_path=str(source / "model_config.json"), text_encoder_repo=str(source / "t5gemma-b-b-ul2"),
        output_dir=str(destination), dtype="bfloat16", skip_sanity_check=True))
    del namespace
    gc.collect()
    for notice in ("LICENSE.md", "LICENSE_GEMMA.md", "NOTICE"):
        if (source / notice).is_file():
            (destination / notice).write_bytes((source / notice).read_bytes())


def prepare_variant(model, destination, cache, source=None, check_access=False):
    if model == MINIMAX_MODEL:
        os.environ["HF_DEACTIVATE_ASYNC_LOAD"] = "1"
    from ai_model_variants import prepare_int8
    if model == "ace-step-v15-xl-turbo":
        from huggingface_hub import snapshot_download, try_to_load_from_cache
        repo = "ACE-Step/acestep-v15-xl-turbo-diffusers"
        revision = "200ba991ae448051e14b0183157e35c2d27c9fb0"
        ace_cache = Path.home() / ".cache/ace-step/diffusers"
        cached = try_to_load_from_cache(repo, "model_index.json", revision=revision, cache_dir=str(ace_cache))
        if source is None and isinstance(cached, str):
            source = Path(cached).parent
        if source is None:
            # The source revision is the official Diffusers conversion already
            # used by the original slot. Never download arbitrary remote code.
            source = Path(snapshot_download(repo, revision=revision, cache_dir=str(ace_cache),
                allow_patterns=["*.json", "*.safetensors", "tokenizer/*", "LICENSE*", "NOTICE"],
                tqdm_class=hub_progress_class()))
    if check_access:
        if source is None:
            download(model, destination, cache, check_access=True)
        return
    if source is None:
        source = destination.with_name(destination.name + "-original")
        if source.exists():
            raise ValueError("The original staging folder already exists; choose a new destination.")
        try:
            download(model, source, cache, validate_load=False)
            prepare_int8(source, destination, model)
        finally:
            # Only our precisely named staging folder is disposable.
            if source.exists():
                shutil.rmtree(source)
    else:
        if model == STABLE_MODEL and not (source / "model_index.json").is_file():
            converted = destination.with_name(destination.name + "-original")
            if converted.exists():
                raise ValueError("The conversion staging folder already exists; choose a new destination.")
            try:
                prepare(source, converted, cache, validate_load=False)
                prepare_int8(converted, destination, model)
            finally:
                if converted.exists():
                    shutil.rmtree(converted)
        else:
            prepare_int8(source, destination, model)


if __name__ == "__main__":
    # Transformers 5.27 can otherwise fetch executable kernels while loading
    # local Qwen weights, even with local_files_only=True.
    os.environ["USE_HUB_KERNELS"] = "0"
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path)
    mode.add_argument("--stage-stable", type=Path, help=argparse.SUPPRESS)
    mode.add_argument("--prepare-minimax-original", type=Path)
    mode.add_argument("--verify-windows-runtime", choices=["cpu", "cu128"])
    mode.add_argument("--download-model", choices=[*HUB_MODELS, "ace-step-v15-xl-turbo"])
    parser.add_argument("--variant", choices=["original", "int8"], default="original")
    parser.add_argument("--reuse-root", type=Path)
    parser.add_argument("--check-access", action="store_true")
    parser.add_argument("--destination", type=Path)
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    if not args.verify_windows_runtime and not args.prepare_minimax_original and not (args.destination and args.cache):
        parser.error("--destination and --cache are required for model setup")
    try:
        if args.verify_windows_runtime:
            verify_windows_runtime(args.verify_windows_runtime)
        elif args.stage_stable:
            _convert(args.stage_stable, args.destination, args.cache)
        elif args.prepare_minimax_original:
            prepare_original_weights(args.prepare_minimax_original)
        elif args.variant == "int8":
            if not args.download_model:
                raise ValueError("INT8 preparation requires the selected model ID.")
            prepare_variant(args.download_model, args.destination, args.cache,
                            source=args.reuse_root, check_access=args.check_access)
        elif args.download_model:
            download(args.download_model, args.destination, args.cache, check_access=args.check_access)
        else:
            prepare(args.source, args.destination, args.cache)
    except Exception as exc:
        # Do not echo HTTP headers, request URLs or credentials in installer logs.
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (401, 403):
            message = ("Hugging Face access was denied. Open the model page, accept its terms and wait for access approval, "
                       "then retry with a read token from that account that permits access to this model.")
        else:
            message = str(exc)
            token = os.environ.get("HF_TOKEN")
            if token:
                message = message.replace(token, "[redacted]")
        print(f"Setup failed: {message}", file=sys.stderr, flush=True)
        sys.exit(1)

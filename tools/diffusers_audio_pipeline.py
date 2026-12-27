"""Model-specific Diffusers contracts; no vendored model inference or fallback.

Kept independent of IPC so request routing and preserved samples can be tested
without loading multi-gigabyte weights. Generation never downloads checkpoints.
"""
from __future__ import annotations

import hashlib
import math
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from ai_memory_manager import (GIB, MiniMaxMemoryPlan, plan_minimax_memory,
                               plan_audio_memory, available_host_memory, module_weight_bytes)

STABLE_MODEL = "stable-audio-3-medium"
MINIMAX_MODEL = "minimax-music-3"

# Original MiniMax Music 3 Qwen3 checkpoint. Other architectures, tied
# embeddings and checkpoint key conversions need their own loader review.
_MINIMAX_LM_CONFIG = "34ded58fcd5e8181557f1417e76af9f3e95109a5ce113a4771fd16f8625b53c0"


def _stream_minimax_language_model(folder, bank, *, direct=False):
    import torch
    from accelerate import init_empty_weights
    from transformers import AutoModelForCausalLM, Qwen3Config

    path = folder / "config.json"
    if path.stat().st_size > 65536 or hashlib.sha256(path.read_bytes()).hexdigest() != _MINIMAX_LM_CONFIG:
        raise ValueError("Unsupported MiniMax language model configuration for disk streaming. "
                         "Use the original MiniMax Music 3 snapshot.")
    config = Qwen3Config.from_pretrained(str(folder), local_files_only=True)
    # Leave the small, computed rotary buffers on CPU. Only parameters are
    # placeholders, and they must all have matching checkpoint entries.
    with init_empty_weights(include_buffers=False):
        model = AutoModelForCausalLM.from_config(config, dtype=torch.bfloat16)
    if direct:
        from ai_model_variants import _mapped_shards
        state = _mapped_shards(folder, "model.safetensors.index.json", bank)
        if any(t.dtype != torch.bfloat16 for t in state.values()):
            raise ValueError("Expected the original BF16 MiniMax language model.")
        model.load_state_dict(state, strict=True, assign=True)
        model.requires_grad_(False)
        bank.bind(model)
    else:
        bank.add(model, stream_from=folder)
    return model.eval()


def cuda_memory_budget() -> int | None:
    import torch
    try:
        # Cached allocations owned by this worker can be reused on the next call.
        return int(torch.cuda.mem_get_info()[0] + torch.cuda.memory_reserved())
    except (RuntimeError, OSError, AttributeError):
        return None


def _shares_audio_modules(base, candidate):
    import torch
    def modules(pipe):
        return {key: obj for key, obj in pipe.components.items() if isinstance(obj, torch.nn.Module)}

    existing, selected = modules(base), modules(candidate)
    return bool(existing) and existing.keys() == selected.keys() and all(
        selected[key] is obj for key, obj in existing.items())


def memory_snapshot(device: str) -> dict[str, Any]:
    import torch
    result: dict[str, Any] = {"availableRamBytes": available_host_memory()}
    try:
        import psutil
        memory = psutil.Process().memory_info()
        result["workerRssBytes"] = memory.rss
        if hasattr(memory, "private"):
            result["workerPrivateBytes"] = memory.private
    except (ImportError, OSError):
        pass
    from ai_execution_policy import accelerator_api
    kind = device.split(":")[0]
    if kind in {"cuda", "xpu"}:
        api = accelerator_api(torch, device)
        try:
            result.update(freeVramBytes=int(api.mem_get_info(device)[0]),
                          allocatedBytes=api.memory_allocated(device), reservedBytes=api.memory_reserved(device),
                          peakAllocatedBytes=api.max_memory_allocated(device),
                          peakReservedBytes=api.max_memory_reserved(device))
        except (AttributeError, RuntimeError, OSError):
            result["deviceMemoryStatus"] = "unavailable"
        try:
            stats = api.memory_stats(device)
            result["inactiveSplitBytes"] = stats.get("inactive_split_bytes.all.current")
            result["cachedBytes"] = api.memory_reserved(device) - api.memory_allocated(device)
        except (AttributeError, RuntimeError, OSError):
            pass
    elif kind == "mps":
        result["unifiedMemory"] = True
        result["allocatedBytes"] = torch.mps.current_allocated_memory()
    return result


@contextmanager
def observe_generation(pipe: Any, model_id: str, duration: float, steps: int, callback):
    """Observe supported module boundaries without replacing upstream inference.

    MiniMax's custom autoregressive loop has no public progress callback. Count
    completed decoder forwards; report an upper bound since EOS may finish early.
    Diffusion chunks/decoding remain indeterminate unless a public callback exists.
    """
    handles = []
    started = time.monotonic()
    phase_started = started
    phase = "preparing_audio"
    timings: dict[str, float] = {}
    frames = 0

    def report(next_phase, message, fraction=-1.0):
        nonlocal phase, phase_started
        now = time.monotonic()
        if next_phase != phase:
            timings[phase] = timings.get(phase, 0) + now - phase_started
            phase, phase_started = next_phase, now
        if callback:
            callback(next_phase, message, fraction)

    def boundary(name, message):
        def hook(_module, _args):
            if phase != name:
                report(name, message)
        return hook

    def frame_done(_module, _args, _output):
        nonlocal frames
        frames += 1
        maximum = max(1, int(duration * pipe.frame_rate))
        completed = max(0, frames - 2)  # Text prefill, then the audio-start advance.
        if completed % 10 == 0:
            report("generating_tokens", f"Composing audio: {completed} of up to {maximum} frames.")

    def attach(module, hook, post=False):
        method = "register_forward_hook" if post else "register_forward_pre_hook"
        if hasattr(module, method):
            handles.append(getattr(module, method)(hook))

    try:
        if model_id == MINIMAX_MODEL:
            attach(pipe.language_model.model, frame_done, True)
        attach(getattr(pipe, "transformer", None), boundary("denoising", "Synthesizing audio."))
        attach(getattr(pipe, "vocoder", None), boundary("decoding_audio", "Decoding audio waveform."))
        # Audio VAEs call decode directly, so observe their decoder module.
        attach(getattr(getattr(pipe, "vae", None), "decoder", None),
               boundary("decoding_audio", "Decoding audio waveform."))
        yield report, timings
    finally:
        for handle in handles:
            handle.remove()
        timings[phase] = timings.get(phase, 0) + time.monotonic() - phase_started
        timings["total"] = time.monotonic() - started


def normalize_song_lyrics(lyrics: str) -> str:
    import re
    # MiniMax drops words on the same line as a leading structure tag.
    return re.sub(r"(?m)^(\s*\[[^\]\r\n]+\])[ \t]*(\S)", r"\1\n\2", lyrics).strip()


def model_workflows(model_id: str) -> set[str]:
    if model_id == STABLE_MODEL:
        return {"text-to-audio", "variation", "inpaint-selection", "continue-clip"}
    if model_id == MINIMAX_MODEL:
        return {"lyrics-style", "structured-song"}
    raise ValueError(f"Unsupported audio model: {model_id}")


class DiffusersAudioSession:
    def __init__(self, root: Path, model_id: str = STABLE_MODEL, *, conservative: bool = False,
                 request_duration: float | None = None, requested_device: str | None = None,
                 attention: str = "native", placement: str = "auto", request_prompt_tokens: int = 5000,
                 quantization: str = "none", int8_reserve_bytes: int = 3 * GIB, compilation: bool = False,
                 require_direct: bool = False) -> None:
        if model_id == STABLE_MODEL and quantization == "torchao-int8":
            raise ValueError("TorchAO INT8 is excluded for Stable Audio: the preview failed user audition")
        if quantization == "fp8-storage" and model_id != STABLE_MODEL:
            raise ValueError("FP8 storage has no qualified model-specific loader here")
        import torch
        # This separate worker must not create a full-machine CPU thread pool
        # beside live monitoring. GPU offload still consumes RAM/bandwidth.
        torch.set_num_threads(4)
        self.model_id = model_id
        self.root = root
        self.conservative = conservative
        self._active_pipe = None
        self._placement = None
        self._partial = None
        self._int8_stage = None
        self._int8_disk_store = None
        self._loaded_disk_bank = None
        self._audio_checkpoint = None
        self.request_duration = request_duration
        self.request_prompt_tokens = request_prompt_tokens
        self.requested_device = requested_device
        self.compilation = compilation
        self.attention = attention
        self.placement = placement
        self.quantization = quantization
        from ai_model_variants import MARKER, validate_variant, require_int8_device
        saved_int8 = (root / MARKER).is_file()
        if saved_int8:
            validate_variant(root, model_id)
            require_int8_device(torch)
            quantization = self.quantization = "int8"
            placement = self.placement = "model-offload" if model_id == MINIMAX_MODEL else "resident"
            # Explicit saved INT8 uses the bounded stage adapter; reserve still
            # includes cache bytes separately and is checked again at runtime.
            if model_id == MINIMAX_MODEL:
                int8_reserve_bytes = 3 * GIB // 2
        int8_stage = model_id == MINIMAX_MODEL and quantization == "int8" and placement == "model-offload"
        if int8_reserve_bytes not in {3 * GIB // 2, 2 * GIB, 3 * GIB} or (int8_reserve_bytes != 3 * GIB and not int8_stage):
            raise ValueError("Only INT8 stage qualification can evaluate a reduced device reserve.")
        if int8_stage and (request_duration is None or not math.isfinite(request_duration) or request_duration <= 0):
            raise ValueError("INT8 stage placement requires a positive, finite request-duration budget.")
        if quantization != "none" and conservative:
            raise ValueError("Quantized candidates cannot silently change their qualified placement on retry.")
        if quantization != "none" and placement != "resident" and not int8_stage:
            raise ValueError("Quantization evaluation requires explicit resident placement; offload combinations are unqualified.")
        from ai_execution_policy import quantization_kwargs, optimization_candidates
        quant_kwargs = {} if saved_int8 or quantization == "fp8-storage" else quantization_kwargs(quantization, modular=model_id == MINIMAX_MODEL)
        model_workflows(model_id)
        self.device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
        from ai_execution_policy import select_device, activate_device
        # Keep minimal fake Torch fixtures usable; real runtimes enumerate all
        # adapters and set the current CUDA/XPU index before model allocation.
        self.device_spec = None
        if hasattr(torch.cuda, "device_count"):
            self.device_spec = select_device(torch, requested_device)
            activate_device(torch, self.device_spec)
            self.device = self.device_spec.device.split(":")[0]
        self.sample_rate = 44100
        self.io_channels = 2
        dtype = torch.bfloat16 if self.device == "cuda" else torch.float32
        if (self.device == "mps" and model_id == STABLE_MODEL and quantization == "none"
                and placement in {"auto", "model-offload"}):
            from ai_execution_policy import require_metal_capacity, stable_mps_requirement, stable_mps_placement
            required = stable_mps_requirement(torch, root, request_duration)
            if required is not None:
                available = require_metal_capacity(torch, required)
                dtype = torch.bfloat16
                self.placement = (stable_mps_placement(available, required)
                                  if placement == "auto" and not conservative else "model-offload")
                quant_kwargs["low_cpu_mem_usage"] = True
        if self.device == "cuda" and not torch.cuda.is_bf16_supported():
            dtype = torch.float32  # Avoid silently using unsupported BF16 kernels.
        self.dtype = dtype
        if dtype == torch.float32 and not (model_id == MINIMAX_MODEL and self.device == "cuda"
                and quantization == "none" and placement in {"auto","partial-resident-disk"}):
            from ai_execution_policy import check_host_capacity
            check_host_capacity(root, float_bytes=4, require_measurement=self.device == "mps")
        self.execution_device = self.device_spec.device if self.device_spec else self.device
        if quantization == "fp8-storage":
            from ai_layerwise_storage import validate_fp8_device
            validate_fp8_device(torch, self.execution_device)
        if compilation and (model_id != STABLE_MODEL or self.device != "cuda" or torch.version.hip
                            or placement != "resident" or quantization != "none"):
            raise ValueError("Compilation requires Original Stable Audio with resident NVIDIA CUDA placement")
        backend = "ROCm" if self.device == "cuda" and torch.version.hip else self.device.upper()
        self.execution_details = {"device": backend, "precision": str(dtype).removeprefix("torch."),
                                  "attentionPolicy": "PyTorch SDPA (automatic)",
                                  "offload": "model-offload" if self.device == "cuda" else "resident",
                                  "streaming": False}
        if self.device == "cuda" and hasattr(torch.cuda, "get_device_name"):
            self.execution_details["physicalDevice"] = torch.cuda.get_device_name()
        else:
            self.execution_details["physicalDevice"] = "Apple Metal" if self.device == "mps" else "CPU"
        if self.device_spec is not None:
            self.execution_details["physicalDevice"] = self.device_spec.name
        self.execution_details["fallbackReason"] = (
            "Retrying with reduced device memory use after an out-of-memory error."
            if conservative else "" if self.device != "cpu" else "No supported GPU is available in this runtime.")
        self.pipelines: dict[str, Any] = {}
        if model_id == STABLE_MODEL:
            from diffusers import StableAudio3Pipeline
            if not (root / "model_index.json").is_file():
                raise RuntimeError("Import a converted Stable Audio 3 Diffusers folder (model_index.json), not the original checkpoint. See AI Tools setup instructions.")
            if placement not in {"auto", "resident", "model-offload"}:
                raise ValueError("Stable Audio only qualifies resident and component offload; group/sequential modes are excluded.")
            direct = {}
            if (self.device == "cuda" and dtype == torch.bfloat16 and quantization == "none"
                    and not compilation and not conservative and not getattr(getattr(torch, "version", None), "hip", None)):
                from ai_model_variants import direct_audio_components
                direct, self._audio_checkpoint = direct_audio_components(root, model_id)
            if require_direct and not direct:
                raise ValueError("Direct Stable Audio preload unavailable.")
            self.pipe = StableAudio3Pipeline.from_pretrained(str(root), torch_dtype=dtype, local_files_only=True,
                                                             **direct, **quant_kwargs)
            if direct:
                self.execution_details.update(directComponents=list(direct), diskCacheBytes=0)
            if quantization == "fp8-storage":
                from ai_layerwise_storage import configure_fp8_storage
                self.execution_details["layerwiseStorage"] = configure_fp8_storage(torch, self.pipe.transformer, self.execution_device)
            if not self.pipe.scheduler.config.stochastic_sampling:
                raise RuntimeError("This slot requires distilled Stable Audio 3 Medium, not Medium Base.")
            self.sample_rate = int(self.pipe.vae.config.sampling_rate)
            from ai_attention_policy import configure_same_bounded_windows
            self.execution_details["vaeWindows"] = configure_same_bounded_windows(self.pipe.vae)
        else:
            from diffusers import ComponentsManager, ModularPipeline
            if not (root / "modular_model_index.json").is_file():
                raise RuntimeError("Import the MiniMax Music 3 Modular Diffusers snapshot (modular_model_index.json).")
            manager = ComponentsManager()
            self.pipe = ModularPipeline.from_pretrained(str(root), components_manager=manager, local_files_only=True)
            if int8_stage:
                if self.device != "cuda" or torch.version.hip:
                    raise ValueError("INT8 stage placement is an NVIDIA CUDA qualification candidate only.")
                quant_kwargs["device_map"] = {"language_model": {"": self.execution_device}}
            # Snapshot indexes may still name the public repository. Resolve
            # every component against the imported local root, never the cache.
            required = ("language_model", "condition_encoder", "rvq_depth_decoder", "transformer", "vocoder", "tokenizer", "scheduler")
            load_kwargs = dict(dtype=dtype, local_files_only=True,
                               pretrained_model_name_or_path=str(root), **quant_kwargs)
            automatic_disk = False
            if self.device == "cuda" and placement == "auto" and quantization == "none":
                from ai_execution_policy import minimax_checkpoint_memory, device_budget
                loading = minimax_checkpoint_memory(root, float_bytes=2 if dtype == torch.bfloat16 else 4,
                    duration=request_duration or 300, prompt_tokens=request_prompt_tokens,
                    free_vram=device_budget(torch,self.execution_device),available_ram=available_host_memory())
                if loading:
                    self.execution_details["loadingPlan"] = loading
                    automatic_disk = loading["loadingBacking"] == "disk"
                    budget = device_budget(torch,self.execution_device)
                    if budget is not None and budget < loading["minimumDeviceBytes"]:
                        raise ValueError(f"MiniMax needs at least {loading['minimumDeviceBytes']/GIB:.2f} GiB of available GPU memory for this request; {budget/GIB:.2f} GiB is available.")
            self.execution_details["loadingBacking"] = "disk" if automatic_disk or placement == "partial-resident-disk" else "host-memory"
            from ai_model_variants import can_map_minimax_int8
            mapped_int8 = (int8_stage and saved_int8 and dtype == torch.bfloat16
                           and can_map_minimax_int8(root))
            prepared = None
            if (automatic_disk and not conservative and sys.platform == "win32"
                    and dtype == torch.bfloat16 and request_duration is not None
                    and (available_host_memory() or 0) >= 8 * GIB):
                from ai_model_variants import prepared_minimax_transformer
                prepared = prepared_minimax_transformer(root)
            if require_direct and not mapped_int8 and (prepared is None or loading["placement"] != "partial-resident-disk"):
                raise ValueError("Direct MiniMax preload unavailable for this placement.")
            if prepared is not None:
                from ai_model_variants import MappedCheckpoint, mapped_minimax_transformer
                bank = self._loaded_disk_bank = MappedCheckpoint()
                try:
                    started = time.monotonic()
                    lm = _stream_minimax_language_model(root / "language_model", bank, direct=True)
                    mapped = time.monotonic()
                    transformer = mapped_minimax_transformer(prepared, bank)
                    if transformer is None:
                        raise ValueError("The prepared MiniMax transformer is incompatible.")
                    bank.bind(transformer)
                    self.pipe.update_components(language_model=lm, transformer=transformer)
                    remaining = [name for name in required if name not in ("language_model", "transformer")]
                    self.pipe.load_components(names=remaining, **load_kwargs)
                    self.execution_details.update(inactiveWeights="checkpoint-mapped", mappedAudioTransformer=True,
                        componentLoads=[{"component": "language_model", "device": "cpu", "loader": "mapped-bf16"}],
                        directComponents=["language_model", "transformer"], languageModelMapSeconds=mapped-started,
                        audioLoadSeconds=time.monotonic()-mapped)
                except BaseException:
                    self.close()
                    raise
            elif mapped_int8:
                from ai_model_variants import MappedCheckpoint, mapped_minimax_language_model, mapped_minimax_transformer
                started = time.monotonic()
                self._int8_disk_store = MappedCheckpoint(pipeline_uploads=True)
                self.pipe.update_components(language_model=mapped_minimax_language_model(root, self._int8_disk_store))
                mapped = time.monotonic()
                transformer = mapped_minimax_transformer(root / "transformer", self._int8_disk_store)
                remaining = list(required[1:])
                if transformer is not None:
                    self.pipe.update_components(transformer=transformer)
                    remaining.remove("transformer")
                self.pipe.load_components(names=remaining, dtype=dtype, local_files_only=True,
                                          pretrained_model_name_or_path=str(root))
                self.execution_details.update(inactiveWeights="checkpoint-mapped", diskCacheBytes=0,
                    mappedAudioTransformer=transformer is not None,
                    languageModelMapSeconds=mapped-started, audioLoadSeconds=time.monotonic()-mapped)
            elif int8_stage:
                # Quantization temporarily reads the unquantized LM checkpoint.
                # Do this before other CPU components consume the host budget.
                self.pipe.load_components(names=["language_model"], **load_kwargs)
                if getattr(self.pipe, "language_model", None) is None:
                    raise RuntimeError("MiniMax INT8 language model could not be loaded locally.")
                import gc
                gc.collect()
                torch.cuda.empty_cache()
                # Keep the quantized LM on-device while the large FP32 DiT
                # shards are converted on CPU. Moving it to RAM first overlaps
                # its full CPU copy with checkpoint conversion temporaries.
                self.pipe.load_components(names=list(required[1:]), **load_kwargs)
                gc.collect()
                from ai_partial_offload import move_int8_module
                if saved_int8:
                    from ai_disk_store import DiskWeightStore
                    self._int8_disk_store = DiskWeightStore(
                        [getattr(self.pipe, name) for name in required[:5]], allow_device=True)
                move_int8_module(self.pipe.language_model, "cpu")
                torch.cuda.empty_cache()
            elif (placement == "partial-resident-disk" or automatic_disk) and quantization == "none":
                # Keep one backing owner across loading and inference.
                from ai_disk_store import DiskWeightBank, STREAM_CHUNK_BYTES
                self._loaded_disk_bank = DiskWeightBank()
                try:
                    for name in required:
                        from ai_execution_policy import checkpoint_storage_bytes, device_budget
                        from ai_memory_manager import component_load_on_device
                        size = checkpoint_storage_bytes(root / name, 2 if dtype == torch.bfloat16 else 4)
                        ram = available_host_memory()
                        on_device = self.device == "cuda" and component_load_on_device(
                            size, ram, device_budget(torch, self.execution_device, include_allocated=True))
                        if (name == "language_model" and sys.platform == "win32"
                                and dtype == torch.bfloat16 and not on_device):
                            component = _stream_minimax_language_model(root / name, self._loaded_disk_bank)
                            self.pipe.update_components(language_model=component)
                            self.execution_details.setdefault("componentLoads", []).append({
                                "component": name, "device": "cpu", "loader": "streamed-bf16",
                                "chunkBytes": STREAM_CHUNK_BYTES, "availableRamBefore": ram,
                                "availableRamAfter": available_host_memory()})
                            continue
                        kwargs = dict(load_kwargs, low_cpu_mem_usage=True)
                        if on_device:
                            kwargs["device_map"] = {name: {"": self.execution_device}}
                        self.pipe.load_components(names=[name], **kwargs)
                        component = getattr(self.pipe, name, None)
                        if component is None:
                            raise RuntimeError("MiniMax component could not be loaded: "+name)
                        if hasattr(component, "parameters"):
                            if on_device:
                                from accelerate.hooks import remove_hook_from_module
                                remove_hook_from_module(component, recurse=True)
                                component.hf_device_map = None
                            self._loaded_disk_bank.add(component, allow_device=on_device)
                        self.execution_details.setdefault("componentLoads", []).append({"component":name,
                            "device": self.execution_device if on_device else "cpu",
                            "availableRamBefore":ram, "availableRamAfter":available_host_memory()})
                    # End the loading lease before assigning the inference
                    # budget. In particular, WDDM must be able to retire the
                    # temporary GPU loading pool instead of charging it as a
                    # second resident component.
                    import gc
                    gc.collect()
                    if self.device == "cuda":
                        torch.cuda.empty_cache()
                except BaseException:
                    self.close()
                    raise
            else:
                self.pipe.load_components(**load_kwargs)
            missing = [name for name in required if getattr(self.pipe, name, None) is None]
            if missing:  # Modular load_components logs errors instead of raising.
                raise RuntimeError("MiniMax components could not be loaded locally: " + ", ".join(missing))
            self.sample_rate = int(self.pipe.sampling_rate)
            if self.device == "cuda":
                from ai_execution_policy import device_budget
                free_vram = device_budget(torch,self.execution_device,include_allocated=True)
                available_ram = available_host_memory()
                from ai_execution_policy import minimax_kv_bytes
                lm = self.pipe.language_model
                stage_weights = {name: module_weight_bytes([getattr(self.pipe, name)]) for name in required}
                kv = minimax_kv_bytes(lm.config, duration=request_duration or 300,
                    prompt_tokens=request_prompt_tokens, element_size=2 if dtype == torch.bfloat16 else 4)
                largest_group = max((module_weight_bytes([block]) for block in getattr(getattr(lm, "model", None), "layers", [])), default=0)
                plan = plan_minimax_memory(
                    free_vram=free_vram, available_ram=available_ram,
                    weights_bytes=sum(stage_weights.values()),
                    language_model_bytes=stage_weights["language_model"],
                    bf16=dtype == torch.bfloat16, stage_bytes=stage_weights, kv_bytes=kv,
                    largest_group_bytes=largest_group)
                from dataclasses import replace
                if conservative:
                    plan = replace(plan, mode="group-offload", use_stream=False, low_cpu_mem_usage=False, staging_bytes=0)
                if placement == "group-offload":
                    plan = replace(plan, mode="group-offload", use_stream=False, low_cpu_mem_usage=False, staging_bytes=0)
                if placement in {"resident", "model-offload"}:
                    plan = replace(plan, mode=placement, use_stream=False, low_cpu_mem_usage=False, staging_bytes=0)
                self._minimax_memory_plan = plan
                if placement not in {"auto", "resident", "model-offload", "group-offload", "partial-resident", "partial-resident-disk"}:
                    raise ValueError(f"Unsupported MiniMax placement {placement}.")
                # Delay partial planning until the request duration is known.
                # A conservative byte-BPE prompt bound covers KV storage;
                # exact tokenization still belongs to the upstream encoder.
                partial = None
                if placement == "auto" and plan.mode == "group-offload" and not automatic_disk:
                    self.execution_details["partialResidencyQualification"] = (
                        "standard host-backed group placement")
                if request_duration is not None and quantization == "none" and (
                        not conservative and placement in {"partial-resident", "partial-resident-disk"}
                        or automatic_disk and plan.mode != "resident"):
                    from ai_execution_policy import plan_residency, minimax_kv_bytes
                    lm = self.pipe.language_model
                    blocks = [module_weight_bytes([block]) for block in lm.model.layers]
                    savings = 0
                    if not conservative and any(item.get("loader") in {"streamed-bf16", "mapped-bf16"}
                                                for item in self.execution_details.get("componentLoads", ())):
                        from ai_partial_offload import minimax_vocab_savings
                        savings = minimax_vocab_savings(lm)
                    partial = plan_residency(budget=free_vram, block_bytes=blocks,
                        vocab_savings_bytes=savings,
                        fixed_bytes=module_weight_bytes([lm]) - sum(blocks),
                        peer_bytes=module_weight_bytes([self.pipe.rvq_depth_decoder]),
                        kv_bytes=minimax_kv_bytes(lm.config, duration=request_duration,
                            prompt_tokens=request_prompt_tokens, element_size=next(lm.parameters()).element_size()),
                        available_ram=available_ram)
                    if conservative and partial.reason == "fits":
                        partial = replace(partial, resident_blocks=0,
                            resident_bytes=module_weight_bytes([lm])-sum(blocks), use_stream=False)
                    other_stage = max(module_weight_bytes([getattr(self.pipe, name)]) for name in
                                      ("condition_encoder", "transformer", "vocoder"))
                    if partial.reason != "fits" or (free_vram or 0) < other_stage + partial.reserve_bytes:
                        partial = None
                if (placement in {"partial-resident", "partial-resident-disk"}
                        or automatic_disk and plan.mode != "resident") and partial is None:
                    self.close()
                    raise ValueError("Partial residency does not fit the available stage memory budget.")
                self.execution_details.update(offload=plan.mode, streaming=plan.use_stream,
                    lowCpuMemory=plan.low_cpu_mem_usage, freeVramBytes=free_vram,
                    availableRamBytes=available_ram, memoryPlanReason=plan.reason,
                    stageWeightBytes=stage_weights, requestKvBytes=kv, prefetchStagingBytes=plan.staging_bytes)
                if int8_stage:
                    from ai_execution_policy import device_budget, minimax_kv_bytes
                    lm = self.pipe.language_model
                    kv = minimax_kv_bytes(lm.config, duration=request_duration or 300,
                        prompt_tokens=request_prompt_tokens, element_size=2)
                    from ai_partial_offload import minimax_vocab_savings
                    savings = minimax_vocab_savings(lm, int8=True) if mapped_int8 else 0
                    stage_bytes = max(module_weight_bytes([lm, self.pipe.rvq_depth_decoder]) - savings,
                        *(module_weight_bytes([getattr(self.pipe, name)]) for name in
                          ("condition_encoder", "transformer", "vocoder")))
                    # Quantization scales and operator state need headroom too.
                    self._int8_minimum = stage_bytes + kv + int8_reserve_bytes
                    budget = device_budget(torch, self.execution_device, include_allocated=True)
                    if budget is None or budget < self._int8_minimum:
                        available = f"{budget/GIB:.2f} GiB" if budget is not None else "unknown"
                        raise ValueError(f"INT8 needs {self._int8_minimum/GIB:.2f} GiB of available GPU memory "
                                         f"including the request cache and reserve; {available} is available after loading. "
                                         "Close unused GPU applications and retry.")
                    from ai_partial_offload import Int8StagePlacement
                    self._int8_stage = Int8StagePlacement(self.pipe, self.execution_device,
                        disk_store=self._int8_disk_store, compact_vocab=bool(savings))
                    self.execution_details["vocabSavingsBytes"] = savings
                    self.execution_details.update(offload="model-offload", quantizedStage="experimental",
                        requiredDeviceBytes=self._int8_minimum, deviceReserveBytes=int8_reserve_bytes)
                    if self._int8_disk_store is not None and not mapped_int8:
                        self.execution_details.update(inactiveWeights="disk-backed", diskCacheBytes=self._int8_disk_store.bytes)
                elif partial is not None:
                    from dataclasses import asdict
                    from ai_partial_offload import PartialStagePlacement
                    transfer = None
                    if (prepared is not None and savings and partial.use_stream
                            and getattr(torch.version, "cuda", None) == "12.8"):
                        from ai_minimax_transfer import MatrixStage, projection_groups
                        groups = projection_groups(lm.model.layers)
                        if groups:
                            transfer = MatrixStage(groups, self.execution_details)
                    self._partial = PartialStagePlacement(self.pipe, partial, self.execution_device,
                        disk_backed=placement == "partial-resident-disk" or automatic_disk,
                        disk_store=self._loaded_disk_bank, transfer=transfer)
                    self._loaded_disk_bank = None  # Stage placement owns retirement now.
                    self.execution_details.update(offload="partial-resident", streaming=partial.use_stream and transfer is None,
                        lowCpuMemory=False, residency=asdict(partial))
                    if self._partial.disk_store is not None:
                        self.execution_details["diskCacheBytes"] = self._partial.disk_store.bytes
                    self.execution_details["memoryPlanReason"] = (
                        "Automatic disk backing bounds host copies and retains the GPU blocks that fit"
                        if automatic_disk else "Explicit partial residency")
                elif plan.mode == "resident":
                    self.pipe.to(self.execution_device)
                else:
                    if plan.mode == "group-offload":
                        # The default manager estimates whole-model footprints,
                        # which is wrong for a streamed LM. Follow the pinned
                        # manager's custom-strategy contract: LM and RVQ are used
                        # together; later stages can retire their resident peers.
                        pair = (self.pipe.language_model, self.pipe.rvq_depth_decoder)

                        def offload_stage(hooks, model_id, model, execution_device):
                            if any(model is member for member in pair):
                                return [hook for hook in hooks
                                        if not any(hook.model is member for member in pair)]
                            return hooks

                        manager.enable_auto_cpu_offload(device=self.execution_device, memory_reserve_margin="3GiB",
                                                       offload_strategy=offload_stage)
                        from diffusers.hooks.group_offloading import apply_group_offloading
                        apply_group_offloading(self.pipe.language_model,
                            onload_device=torch.device(self.execution_device), offload_type="leaf_level",
                            use_stream=plan.use_stream, low_cpu_mem_usage=plan.low_cpu_mem_usage)
                    else:
                        manager.enable_auto_cpu_offload(device=self.execution_device, memory_reserve_margin="3GiB")
            else:
                if placement not in {"auto", "resident"}:
                    raise ValueError(f"MiniMax {self.device} currently supports resident placement only.")
                self.pipe.to(self.execution_device)
        components = getattr(self.pipe, "components", {})
        self.execution_details["weightsBytes"] = module_weight_bytes(components.values())
        self.execution_details["executionDevice"] = self.execution_device
        self.execution_details["quantization"] = quantization
        self.execution_details["modelVariant"] = "int8" if saved_int8 else "original"
        if model_id == MINIMAX_MODEL:
            from ai_execution_policy import MINIMAX_PROMPT_MEASUREMENT
            self.execution_details.update(promptTokens=request_prompt_tokens,
                                          promptMeasurement=MINIMAX_PROMPT_MEASUREMENT)
        from ai_execution_policy import model_execution_capabilities
        self.execution_details["capabilities"] = model_execution_capabilities(model_id, backend.lower())
        self.execution_details["optimizations"] = optimization_candidates()
        from ai_attention_policy import configure_attention
        self.execution_details["attention"] = configure_attention(components, backend.lower(), attention)
        if compilation:
            from ai_execution_policy import compile_components
            self.execution_details["compilation"] = compile_components(components, self.execution_device)

    def close(self):
        if getattr(self, "_audio_checkpoint", None) is not None:
            self._audio_checkpoint.close()
            self._audio_checkpoint = None
        if getattr(self, "_loaded_disk_bank", None) is not None:
            self._loaded_disk_bank.close()
            self._loaded_disk_bank = None
        if self._int8_stage is not None:
            self._int8_stage.close()
            self._int8_stage = None
        if getattr(self, "_int8_disk_store", None) is not None:
            self._int8_disk_store.close()
            self._int8_disk_store = None
        if self._partial is not None:
            self._partial.close()
            self._partial = None

    def _fit_cached_minimax(self, budget):
        """Re-budget the existing streamed checkpoint before discarding it."""
        from dataclasses import asdict
        from ai_execution_policy import plan_residency

        if not any(item.get("loader") in {"streamed-bf16", "mapped-bf16"}
                   for item in self.execution_details.get("componentLoads", ())):
            return False
        current = self._partial.plan
        weights = self.execution_details["stageWeightBytes"]
        other = max(weights[name] for name in ("transformer", "vocoder", "condition_encoder"))
        if budget < other + current.reserve_bytes:
            return False
        blocks = [module_weight_bytes([block]) for block in self.pipe.language_model.model.layers]
        plan = plan_residency(budget=budget, block_bytes=blocks,
            vocab_savings_bytes=current.vocab_savings_bytes,
            fixed_bytes=weights["language_model"] - sum(blocks),
            peer_bytes=weights["rvq_depth_decoder"], kv_bytes=current.kv_bytes,
            available_ram=available_host_memory())
        if not self._partial.reduce_residency(plan):
            return False
        self.execution_details.update(residency=asdict(plan), previousResidentBlocks=current.resident_blocks,
            replanBudgetBytes=budget, memoryPlanReason="Reduced resident layers to reuse the disk cache")
        return True

    def rebudget_mapped_original(self, duration, prompt_tokens):
        """Refresh the idle placement's KV budget before needs_reload checks device capacity."""
        if self._partial is None or self.execution_details.get("inactiveWeights") != "checkpoint-mapped":
            return False
        from dataclasses import asdict, replace
        from ai_execution_policy import minimax_kv_bytes
        kv = minimax_kv_bytes(self.pipe.language_model.config, duration=duration,
                              prompt_tokens=prompt_tokens, element_size=2)
        self._partial.plan = replace(self._partial.plan, kv_bytes=kv)
        self.request_duration, self.request_prompt_tokens = duration, prompt_tokens
        self.execution_details.update(requestKvBytes=kv, promptTokens=prompt_tokens,
                                      residency=asdict(self._partial.plan))
        return True

    def rebudget_mapped_int8(self, duration, prompt_tokens):
        """Recheck the real request after speculative loading, before stage activation."""
        if self.execution_details.get("inactiveWeights") != "checkpoint-mapped":
            return False
        from ai_execution_policy import minimax_kv_bytes
        kv = minimax_kv_bytes(self.pipe.language_model.config, duration=duration,
                              prompt_tokens=prompt_tokens, element_size=2)
        self._int8_minimum += kv - self.execution_details["requestKvBytes"]
        self.request_duration, self.request_prompt_tokens = duration, prompt_tokens
        self.execution_details.update(requestKvBytes=kv, requiredDeviceBytes=self._int8_minimum,
                                      promptTokens=prompt_tokens)
        return True

    def needs_reload(self) -> bool:
        if self.device != "cuda" or self.model_id != MINIMAX_MODEL or self.conservative:
            return False
        from ai_execution_policy import device_budget
        import torch
        budget = device_budget(torch, self.execution_device, include_allocated=True)
        if self._int8_stage is not None:
            return budget is None or budget < self._int8_minimum
        mode = self.execution_details["offload"]
        if mode == "partial-resident":
            required = self._partial.plan
            minimum = required.resident_bytes + required.transient_bytes + required.reserve_bytes + required.kv_bytes
            minimum += module_weight_bytes([self.pipe.rvq_depth_decoder])
            return budget is not None and budget < minimum and not self._fit_cached_minimax(budget)
        plan = getattr(self, "_minimax_memory_plan", None)
        if plan is not None and plan.resident_required_bytes is not None:
            minimum = {"resident": plan.resident_required_bytes, "model-offload": plan.stage_required_bytes,
                       "group-offload": plan.group_required_bytes}[mode]
            if mode == "group-offload" and self.execution_details["streaming"]:
                ram = available_host_memory()
                if ram is None or ram < plan.staging_bytes + 3*GIB:
                    return True
            return (minimum is not None and budget is not None and budget < minimum
                    and (mode != "group-offload" or self.execution_details["streaming"]))
        scale = 1 if self.execution_details["precision"] == "bfloat16" else 2
        minimum = ({"resident": 23, "model-offload": 22, "group-offload": 8}[mode] * scale
                   + (0 if mode == "group-offload" else 3)) * GIB
        return budget is not None and budget < minimum and (mode != "group-offload" or self.execution_details["streaming"])

    def _configure_stable(self, pipe, duration):
        import torch
        metal = self.device == "mps" and self.dtype == torch.bfloat16
        if not metal and self.device not in {"cuda", "xpu"}:
            pipe.to(getattr(self, "execution_device", self.device))
            return
        from ai_execution_policy import device_budget
        components = list(self.pipe.components.values())
        weights = module_weight_bytes(components)
        largest = max((module_weight_bytes([component]) for component in components), default=0)
        if metal:
            mode = self.placement
        elif self.placement != "auto" and not self.conservative:
            mode = self.placement
        else:
            mode = plan_audio_memory(device_budget(torch, self.execution_device, include_allocated=True),
                                     weights, largest, duration, self.conservative, allow_group=False)
        if self._active_pipe is pipe and self._placement == mode:
            return
        if mode == self._placement == "resident":
            # Stable's text, variation and inpainting adapters can share
            # every loaded module. Switching adapters then costs no copies.
            if metal or (getattr(self, "_audio_checkpoint", None) is not None
                         and _shares_audio_modules(self.pipe, pipe)):
                self._active_pipe = pipe
                return
        # Source pipelines share modules. Retire the previous hook owner before
        # installing a new one; never stack model and sequential hooks.
        if self._active_pipe is not None:
            self._active_pipe.remove_all_hooks()
        pipe.remove_all_hooks()
        pipe.to("cpu")
        if mode == "resident":
            if getattr(self, "_audio_checkpoint", None) is not None:
                for name in self.execution_details["directComponents"]:
                    self._audio_checkpoint.move_module(getattr(pipe, name), self.execution_device)
            pipe.to(self.execution_device)
        else:
            pipe.enable_model_cpu_offload(device=self.execution_device)
        self._active_pipe, self._placement = pipe, mode
        self.execution_details.update(offload=mode, weightsBytes=weights)
        if not metal:
            self.execution_details["freeVramBytes"] = device_budget(torch, self.execution_device)

    def _replan_stable(self, duration):
        import torch
        if (self.model_id == STABLE_MODEL and self.device == "mps" and self.dtype == torch.bfloat16
                and (self._placement is not None or duration > max(30, self.request_duration or 0))):
            from ai_execution_policy import require_metal_capacity, stable_mps_requirement
            required = stable_mps_requirement(torch, self.root, duration)
            if required is None:
                raise ValueError("The Stable Audio snapshot changed. Reload the model before generating.")
            if self._placement is not None:
                torch.mps.synchronize()
                torch.mps.empty_cache()
            resident = 0
            if self._placement == "resident":
                # Count each shared module only once. Unrelated live tensors
                # and cached driver allocations do not provide weight credit.
                modules = self.pipe.components.values()
                resident = module_weight_bytes(m for m in modules if
                    getattr(getattr(m, "device", None), "type", None) == "mps")
            require_metal_capacity(torch, required, after_decode=self._placement is not None,
                                   resident_bytes=resident)
            self.request_duration = duration
            return
        if self.device not in {"cuda", "xpu"} or self.model_id != STABLE_MODEL or self._placement is None:
            return
        components = list(self.pipe.components.values())
        from ai_execution_policy import device_budget, accelerator_api
        weights = module_weight_bytes(components)
        largest = max((module_weight_bytes([component]) for component in components), default=0)
        mode = plan_audio_memory(device_budget(torch, self.execution_device, include_allocated=True), weights, largest, duration, self.conservative,
                                 allow_group=False)
        if self.placement != "auto" and not self.conservative:
            mode = self.placement
        if mode == self._placement:
            return
        # Re-hooking warmed source pipelines can retain invalid device state in
        # this pin. Retire all shared variants before loading a new hook owner.
        import gc
        import torch
        del components
        self.pipe = None
        self.pipelines.clear()
        self._active_pipe = None
        gc.collect()
        accelerator_api(torch, self.device).empty_cache()
        self.__init__(self.root, self.model_id, conservative=self.conservative,
                      requested_device=self.requested_device, attention=self.attention,
                      placement=self.placement, quantization=self.quantization)

    def execution_summary(self) -> str:
        details = self.execution_details
        placement = {"resident": "model stays on device", "model-offload": "CPU model offload",
                     "partial-resident": "GPU resident blocks with CPU block offload",
                     "group-offload": "CPU layer offload"}[details["offload"]]
        if details["streaming"]:
            placement += " with transfer overlap"
            if details.get("lowCpuMemory"):
                placement += " (lower RAM use)"
        physical = details.get("physicalDevice", details["device"])
        precision = details["precision"]
        if details.get("quantization") in {"int8", "torchao-int8"}:
            precision += " / INT8 language model" if self.model_id == "minimax-music-3" else " / INT8 diffusion transformer"
        if details.get("quantization") == "fp8-storage":
            precision += " / experimental FP8 transformer storage"
        summary = f"{physical} · {details['device']} · {precision} · {placement} · automatic SDPA"
        if details.get("compilation", {}).get("state") == "pass":
            summary += " · compiled repeated blocks"
        if details.get("attention", {}).get("requested", "native") != "native":
            summary = summary.replace("automatic SDPA", details["attention"]["requested"] + " attention")
        if details.get("matrixTransfers"):
            transfers = details["matrixTransfers"]
            storage = "lossless BF16 packing" if transfers["mode"] == "packed" else "BF16 matrix staging"
            summary += f" · {storage} · {transfers['residentBlocks']} LM blocks resident"
        elif details.get("residency"):
            summary += f" · {details['residency']['resident_blocks']} LM blocks resident"
        if self.device == "cuda":
            try:
                import torch
                summary += f" · GPU {torch.cuda.memory_allocated(self.execution_device) / GIB:.1f} GiB allocated"
            except (ImportError, RuntimeError, AttributeError):
                pass
        return summary

    def generate(self, *, progress_callback=None, **kwargs):
        import torch
        self._replan_stable(kwargs["duration"])
        if getattr(self, "_partial", None) is not None or getattr(self, "_int8_stage", None) is not None:
            from ai_execution_policy import minimax_prompt_tokens
            if kwargs["duration"] > self.request_duration or minimax_prompt_tokens(
                    self.root, kwargs.get("prompt", ""), kwargs.get("lyrics", ""),
                    tokenizer=self.pipe.tokenizer) > self.request_prompt_tokens:
                raise ValueError("Request exceeds the duration or prompt budget of this placement; reload the session.")
        self._prepare_int8_request()
        bank = getattr(self, "_audio_checkpoint", None) or getattr(self, "_int8_disk_store", None)
        if getattr(bank, "pipeline_uploads", False):
            bank.queued_bytes = 0
        if getattr(self, "_partial", None) is not None:
            self._partial.transfer_bytes = 0
        if self.device in {"cuda", "xpu"}:
            from ai_execution_policy import accelerator_api
            accelerator_api(torch, self.device).reset_peak_memory_stats()
        with observe_generation(self.pipe, self.model_id, kwargs["duration"], kwargs.get("steps", 8), progress_callback) as (report, timings):
            self._report_progress = report
            try:
                from ai_compilation import compilation_proof
                with compilation_proof(getattr(self, "execution_details", {}).get("compilation")):
                    audio = self._generate(**kwargs)
                storage = getattr(self, "execution_details", {}).get("layerwiseStorage")
                if storage:
                    from ai_layerwise_storage import verify_fp8_storage
                    verify_fp8_storage(self.pipe.transformer, storage)
                return audio
            finally:
                self._report_progress = None
                if getattr(self, "_int8_stage", None) is not None:
                    self._int8_stage.release()
                if getattr(self, "_partial", None) is not None:
                    self.execution_details["weightUploadBytes"] = self._partial.transfer_bytes
                    self._partial.release()
                if hasattr(self, "execution_details"):
                    if getattr(bank, "pipeline_uploads", False):
                        self.execution_details["pipelinedUploadBytes"] = bank.queued_bytes
                    self.execution_details.update(memory_snapshot(getattr(self, "execution_device", self.device)))
                    self.execution_details["phaseSeconds"] = timings

    def _prepare_int8_request(self):
        if getattr(self, "_int8_stage", None) is None:
            return
        # All INT8 stages are offloaded between requests. Reclaim cyclic
        # temporary tensors and the previous diffusion pass's allocator cache
        # before growing a fresh AR cache. Keeping that fragmented pool caused
        # a warm 195-second request to OOM after a successful cold request.
        # This happens once per request, never inside the token/step loops.
        import gc
        import torch
        device = self.execution_device
        reserved_before = torch.cuda.memory_reserved(device)
        gc.collect()
        with torch.cuda.device(device):
            torch.cuda.empty_cache()
        self.execution_details["requestCachePolicy"] = "release-unused-between-requests"
        self.execution_details["requestCacheReleasedBytes"] = max(0, reserved_before - torch.cuda.memory_reserved(device))

    def _generate(self, *, workflow: str, prompt: str, duration: float,
                 steps: int = 8, seed: int = -1, lyrics: str = "",
                 init_audio: Any = None, init_noise_level: float = 0.5,
                 inpaint_audio: Any = None, inpaint_mask_start_seconds: float = 0,
                 inpaint_mask_end_seconds: float = 0, cfg_scale: float = 1,
                 negative_prompt: str = "") -> Any:
        import torch
        if workflow not in model_workflows(self.model_id):
            raise ValueError(f"{self.model_id} does not support {workflow}.")
        if workflow == "variation" and init_audio is None:
            raise ValueError("Variation requires source audio.")
        if workflow in {"inpaint-selection", "continue-clip"} and inpaint_audio is None:
            raise ValueError("This workflow requires source audio and an edit range.")
        if workflow == "text-to-audio" and (init_audio is not None or inpaint_audio is not None):
            raise ValueError("Text generation must not reuse a previous source clip.")
        if not math.isfinite(duration) or not 0 < duration <= (300 if self.model_id == MINIMAX_MODEL else 360):
            raise ValueError("Requested duration exceeds this model's supported workflow window.")
        from ai_execution_policy import generator_device as resolve_generator_device
        generator_device = resolve_generator_device(getattr(self, "execution_device", self.device))
        generator = torch.Generator(generator_device)
        generator.manual_seed(seed) if seed >= 0 else generator.seed()
        if self.model_id == MINIMAX_MODEL:
            with torch.inference_mode():
                return self.pipe(prompt=prompt, lyrics=normalize_song_lyrics(lyrics),
                                 audio_duration=duration, num_inference_steps=steps,
                                 generator=generator, output="audios")[0]

        from diffusers import StableAudio3AudioToAudioPipeline, StableAudio3InpaintPipeline
        kind = "inpaint" if inpaint_audio is not None else "variation" if init_audio is not None else "text"
        pipe = self.pipelines.get(kind)
        if pipe is None:
            if self._active_pipe is not None and self._placement != "resident":
                self._active_pipe.remove_all_hooks()
                self._active_pipe = None
            # The pinned from_pipe() casts every component/buffer, defaulting to
            # FP32. Construct from shared components to preserve mixed-precision
            # buffers as well as weights, without copies or dtype conversion.
            pipe = self.pipe if kind == "text" else (
                StableAudio3InpaintPipeline if kind == "inpaint" else StableAudio3AudioToAudioPipeline
            )(**self.pipe.components)
            self.pipelines[kind] = pipe
        self._configure_stable(pipe, duration)
        # Distilled CFG is baked into the weights; negative prompts have no
        # effect at guidance 1. Do not retry while silently dropping arguments.
        kwargs = dict(prompt=prompt, duration=duration, num_inference_steps=steps,
                      silence_padding_duration=0.0,
                      generator=generator, output_type="pt")
        def on_step(_pipe, index, _timestep, values):
            self._report_progress("denoising", f"Denoising step {index + 1}/{steps}.", (index + 1) / steps)
            return values
        kwargs.update(callback_on_step_end=on_step, callback_on_step_end_tensor_inputs=[])
        if kind == "text":
            kwargs["guidance_scale"] = 1.0
        # The source pipelines do not expose CFG at all in this pinned API.
        source = inpaint_audio if kind == "inpaint" else init_audio
        original = None
        if source is not None:
            rate, waveform = source
            if rate != self.sample_rate:
                raise ValueError("Source must be resampled to the pipeline's sample rate before inference.")
            original = waveform.unsqueeze(0) if waveform.ndim == 2 else waveform
            if original.ndim != 3 or original.shape[1] != 2:
                raise ValueError("Expected stereo source shaped (batch, channels, samples).")
            if not torch.isfinite(original).all():
                raise ValueError("Source contains non-finite samples.")
            length = round(duration * self.sample_rate)
            prepared = torch.nn.functional.pad(original[..., :length], (0, max(0, length - original.shape[-1])))
            kwargs["audio"] = prepared
            if kind == "inpaint":
                start, end = inpaint_mask_start_seconds, inpaint_mask_end_seconds
                if not 0 <= start < end <= duration:
                    raise ValueError("Inpaint range must be a nonempty range inside the prepared source.")
                kwargs.update(mask_start_seconds=start, mask_end_seconds=end)
            else:
                if init_noise_level == 0:
                    return original[0]
                if not 0 < init_noise_level <= 1:
                    raise ValueError("Variation amount must be between 0 and 1.")
                kwargs["init_noise_level"] = init_noise_level
        with torch.inference_mode():
            audio = pipe(**kwargs).audios
        required_samples = round(duration * self.sample_rate)
        if audio.ndim != 3 or audio.shape[0] != 1 or audio.shape[1] != 2 or audio.shape[-1] < required_samples:
            raise RuntimeError("Diffusers returned an incomplete or invalid stereo waveform.")
        if not torch.isfinite(audio).all():
            raise RuntimeError("Diffusers returned non-finite audio; output was not published.")
        audio = audio[..., :required_samples].clone()
        if kind == "inpaint" and original is not None:
            # Latent masking cannot guarantee sample-exact unchanged context.
            # Preserve the untouched PCM; crossfade only inside the edit.
            audio = audio.float()
            start = round(inpaint_mask_start_seconds * self.sample_rate)
            end = round(inpaint_mask_end_seconds * self.sample_rate)
            original = original.to(device=audio.device, dtype=audio.dtype)
            available = min(original.shape[-1], audio.shape[-1])
            audio[..., :min(start, available)] = original[..., :min(start, available)]
            if end < available:
                audio[..., end:available] = original[..., end:available]
            fade = min(round(0.01 * self.sample_rate), (end - start) // 2)
            if fade > 0 and start + fade <= available:
                ramp = torch.linspace(0, 1, fade, device=audio.device, dtype=audio.dtype)
                audio[..., start:start + fade] = original[..., start:start + fade] * (1 - ramp) + audio[..., start:start + fade] * ramp
            if fade > 0 and end <= available:
                ramp = torch.linspace(0, 1, fade, device=audio.device, dtype=audio.dtype)
                audio[..., end - fade:end] = audio[..., end - fade:end] * (1 - ramp) + original[..., end - fade:end] * ramp
        return audio[0]

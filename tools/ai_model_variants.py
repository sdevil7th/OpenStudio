"""Offline Original checkpoint mapping and explicit saved INT8 variants.

Only the large language model (MiniMax) or diffusion transformer (ACE/SA3)
is quantized. Audio codecs and conditioning retain their original precision.
"""
from __future__ import annotations

import gc
import json
import os
from pathlib import Path
import shutil
import sys

MODELS = {"ace-step-v15-xl-turbo", "stable-audio-3-medium", "minimax-music-3"}
COMPONENTS = {
    "ace-step-v15-xl-turbo": ("transformer", "condition_encoder", "text_encoder", "vae"),
    "stable-audio-3-medium": ("transformer", "text_encoder", "duration_embedder", "vae"),
    "minimax-music-3": ("language_model", "condition_encoder", "rvq_depth_decoder", "transformer", "vocoder"),
}
MARKER = "openstudio-variant.json"
BITSANDBYTES_VERSION = "0.50.2"


def can_map_minimax_int8(root):
    """Only the reviewed, untied local Qwen3 / BNB serialization."""
    import hashlib
    config = Path(root) / "language_model/config.json"
    return (config.is_file() and config.stat().st_size < 65536 and
            hashlib.sha256(config.read_bytes()).hexdigest() ==
            "3445f253ac645b32c01c62578dd11ca0c4d0fa8f021897711b2ddedaf7283bc0")


def _read_exact(file, view):
    while view:
        count = file.readinto(view)
        if not count:
            raise OSError("Checkpoint truncated during transfer.")
        view = view[count:]


class _UploadQueue:
    """Overlap file reads and DMA on the worker's current CUDA stream."""

    def __init__(self, device, chunk_bytes=16 * 1024**2):
        import torch
        self.stream = torch.cuda.current_stream(device)
        self.slots = [torch.empty(chunk_bytes, dtype=torch.uint8, pin_memory=True) for _ in range(2)]
        self.views = [memoryview(slot.numpy()) for slot in self.slots]
        self.events = [None, None]
        self.index = 0

    def upload(self, file, offset, target):
        raw = target.view(-1).view(self.slots[0].dtype)
        file.seek(offset)
        chunk = self.slots[0].numel()
        for pos in range(0, raw.numel(), chunk):
            i = self.index
            self.index = 1 - i
            if self.events[i] is not None:
                self.events[i].synchronize()
            part = raw[pos:pos+chunk]
            _read_exact(file, self.views[i][:part.numel()])
            part.copy_(self.slots[i][:part.numel()], non_blocking=True)
            self.events[i] = self.stream.record_event()

    def finish(self):
        for event in self.events:
            if event is not None:
                event.synchronize()


class MappedCheckpoint:
    """Keep file identities stable and release the pages touched by each upload."""
    def __init__(self, *, pipeline_uploads=False):
        self.pipeline_uploads = pipeline_uploads
        self.queued_bytes = 0
        self.files = []
        self.locations = {}
        self.offsets = {}
        self.bytes = 0  # No per-worker archive.

    def open(self, path):
        file = path.open("rb", buffering=0)
        self.files.append(file)
        return file

    def bind(self, module):
        """Track original locations even while hooks swap parameter storage."""
        for parameter in module.parameters():
            location = self.locations.get(parameter.data_ptr())
            if location is None or parameter.nbytes != location[2] or not parameter.is_contiguous():
                raise ValueError("Expected an exact view of the stored parameter.")
            self.offsets[id(parameter)] = location

    def read_into(self, parameter, destination):
        import torch
        source, offset, size = self.offsets[id(parameter)]
        if (destination.device.type != "cpu" or not destination.is_contiguous()
                or destination.dtype != parameter.dtype or destination.nbytes != size):
            raise ValueError("Invalid mapped checkpoint staging buffer.")
        view = memoryview(destination.detach().view(-1).view(torch.uint8).numpy())
        source.seek(offset)
        _read_exact(source, view)

    def move_module(self, module, device):
        import torch
        if torch.device(device).type != "cuda":
            raise ValueError("Mapped uploads require a CUDA destination.")
        queue = None
        if self.pipeline_uploads and any(p.nbytes >= 1024**2 and p.data_ptr() in self.locations
                                         for p in module.parameters()):
            from ai_execution_policy import GIB, host_available
            if (host_available() or 0) >= 6 * GIB:
                try:
                    queue = _UploadQueue(device)
                except RuntimeError:
                    # Page locking may be unavailable. Use synchronous views.
                    pass
        try:
            self._move(module, device, queue)
        finally:
            if queue is not None:
                queue.finish()

    def _move(self, module, device, queue):
        import mmap
        import torch
        # Leave permanent CPU views cold. For small or synchronous uploads,
        # short-lived mappings let Windows reclaim touched pages immediately.
        for child in module.modules():
            for param in child.parameters(recurse=False):
                location = self.locations.get(param.data_ptr())
                if location is None:
                    continue
                file, offset, size = location
                if param.nbytes != size or not param.is_contiguous():
                    raise ValueError("Mapped parameter layout changed")
                if queue is not None and size >= 1024**2:
                    target = torch.empty(param.shape, dtype=param.dtype, device=device)
                    queue.upload(file, offset, target)
                    param.data = target
                    self.queued_bytes += size
                else:
                    base = offset - offset % mmap.ALLOCATIONGRANULARITY
                    with mmap.mmap(file.fileno(), size + offset - base, access=mmap.ACCESS_READ, offset=base) as window:
                        # Synchronous DMA must finish before closing this view.
                        param.data = torch.frombuffer(window, dtype=param.dtype, count=param.numel(),
                                                      offset=offset-base).view(param.shape).to(device)
                if getattr(param, "CB", None) is not None:
                    param.CB = param.data
                state = getattr(child, "state", None)
                if getattr(state, "CB", None) is not None:
                    state.CB = param.data
        if self.offsets:
            # For Original, also move ordinary buffers and the small audio
            # modules which are not mapped. INT8 has its own BNB move helper.
            module.to(device)

    def close(self):
        self.offsets.clear()
        self.locations.clear()
        for file in self.files:
            file.close()
        self.files.clear()


def _mapped_shards(folder, index, store):
    import math
    import mmap
    import warnings
    import torch
    from safetensors import safe_open
    paths = {p.name: p for p in folder.glob("*.safetensors") if p.is_file() and not p.is_symlink()}
    if index is None:
        if len(paths) != 1:
            raise ValueError("Expected a single safetensors checkpoint.")
        shards = None
    else:
        index_file = folder / index
        if index_file.stat().st_size > 1024**2:
            raise ValueError("Oversized checkpoint shard index")
        shards = json.loads(index_file.read_text(encoding="utf-8"))["weight_map"]
        if not shards or set(shards.values()) != paths.keys():
            raise ValueError("Checkpoint files disagree with the shard index")
    state = {}
    for name, path in paths.items():
        # Validate the entire layout with safetensors. On Windows a private
        # mapping charges the whole snapshot to the pagefile. Use an OS
        # read-only view instead. Only the stage owner may relocate these
        # tensors: CPU weights never run an operator or receive in-place writes.
        source = store.open(path)
        with safe_open(path, framework="pt", device="cpu", backend="pread") as handle:
            if shards is not None and set(handle.keys()) != {k for k, v in shards.items() if v == name}:
                raise ValueError("Saved tensor names disagree with the shard index")
            offset = 8 + int.from_bytes(source.read(8), "little")
            mapping = mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ)
            for key in handle.offset_keys():
                spec = handle.get_slice(key)
                dtype = {"I8": torch.int8, "U8": torch.uint8, "F32": torch.float32,
                         "BF16": torch.bfloat16}.get(spec.get_dtype())
                shape = spec.get_shape()
                count = math.prod(shape)
                if not count or dtype is None:
                    raise ValueError("Unsupported saved tensor")
                # frombuffer retains its mapping for the lifetime of all views.
                # Torch warns about read-only storage even for pure transfers.
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", message="The given buffer is not writable.*")
                    value = torch.frombuffer(mapping, dtype=dtype, count=count, offset=offset).view(shape)
                # Operator metadata may be updated by the quantizer.
                if key.endswith((".SCB", ".weight_format")):
                    state[key] = value.clone()
                else:
                    state[key] = value
                    store.locations[value.data_ptr()] = (source, offset, value.nbytes)
                offset += value.nbytes
            if offset != len(mapping):
                raise ValueError("Invalid tensor payload length")
    return state


def mapped_minimax_language_model(root, store):
    import torch
    import bitsandbytes as bnb
    from transformers import Qwen3Config, Qwen3ForCausalLM
    folder = root / "language_model"
    config = Qwen3Config.from_pretrained(str(folder), local_files_only=True)
    state = _mapped_shards(folder, "model.safetensors.index.json", store)
    pointers = {tensor.data_ptr() for tensor in state.values()}
    # Let Transformers restore the saved quantization scales and operators.
    # The stage owner performs the only host-to-device transfer.
    model, info = Qwen3ForCausalLM.from_pretrained(None, config=config, state_dict=state,
        local_files_only=True, dtype=torch.bfloat16, device_map={"": "cpu"}, output_loading_info=True)
    if (info.get("missing_keys") or info.get("mismatched_keys") or info.get("error_msgs")
            or sum(isinstance(m, bnb.nn.Linear8bitLt) for m in model.modules()) != 253
            or any(p.device.type != "cpu" or p.data_ptr() not in pointers for p in model.parameters())):
        raise ValueError("Saved MiniMax INT8 weights could not be mapped without conversion.")
    return model.eval()


_DIT_INDEX = "diffusion_pytorch_model.safetensors.index.json"
_DIT_CONFIG = "f60856be934127a8b8223510aff2e38a9efd8bbdbc230c3d3339b96e2cb12f00"

# These snapshots already store the inference precision. Loading an unrelated
# model via a bare state dict could skip Diffusers key remapping or casting.
_DIRECT_AUDIO = {
    "ace-step-v15-xl-turbo": {
        "transformer": ("AceStepTransformer1DModel", "6b6753b2833681bb0ad3363be71cafaa2b0a751146bbeb4e8ae485a407fa5775", _DIT_INDEX),
    },
    "stable-audio-3-medium": {
        "transformer": ("StableAudio3DiTModel", "f1d2612c78c9fe557bf7fe84a3de4ebd5efd1eab8e5cb966051f14aa2da48d06", None),
        "vae": ("AutoencoderSAME", "7bcde3c162cac6ead6b760a29d615debf1ced43eb130860507905eddfde57154", None),
    },
}


def direct_audio_available(root, model_id):
    import hashlib
    from ai_execution_policy import checkpoint_storage_bytes
    if sys.platform != "win32" or model_id not in _DIRECT_AUDIO:
        return False
    try:
        # Older installed workers can use the regular Diffusers loader until
        # their safetensors runtime supports read-only, ordered tensor access.
        import inspect
        from safetensors import safe_open
        if not hasattr(safe_open, "offset_keys") or "backend" not in inspect.signature(safe_open).parameters:
            return False
        for name, (_, digest, index) in _DIRECT_AUDIO[model_id].items():
            folder = Path(root) / name
            config = folder / "config.json"
            files = list(folder.glob("*.safetensors"))
            if (not files or (not index and len(files) != 1)
                    or any(path.is_symlink() or not path.is_file() for path in files)
                    or not config.is_file() or config.stat().st_size > 65536
                    or hashlib.sha256(config.read_bytes()).hexdigest() != digest
                    or (index and not (folder / index).is_file())
                    or not checkpoint_storage_bytes(folder, 2, required_float_dtype="BF16")):
                return False
        return True
    except (ImportError, OSError, ValueError, KeyError, TypeError):
        return False


def direct_audio_components(root, model_id):
    import torch
    import diffusers
    from accelerate import init_empty_weights
    if not direct_audio_available(root, model_id):
        return {}, None
    store = MappedCheckpoint(pipeline_uploads=True)
    components = {}
    try:
        for name, (class_name, _, index) in _DIRECT_AUDIO[model_id].items():
            folder = Path(root) / name
            cls = getattr(diffusers, class_name)
            config = cls.load_config(str(folder), local_files_only=True)
            with init_empty_weights(include_buffers=False):
                module = cls.from_config(config)
            state = _mapped_shards(folder, index, store)
            if any(t.dtype != torch.bfloat16 for t in state.values()):
                raise ValueError("Expected BF16 audio weights.")
            module.load_state_dict(state, strict=True, assign=True)
            # Preserve non-persistent FP32 buffers such as SAME rotary
            # frequencies. The checkpoint already carries BF16 parameters.
            module.requires_grad_(False).eval()
            store.bind(module)
            components[name] = module
        return components, store
    except BaseException:
        store.close()
        raise


def _reviewed_transformer(folder):
    import hashlib
    config = folder / "config.json"
    return (config.is_file() and config.stat().st_size < 65536
            and hashlib.sha256(config.read_bytes()).hexdigest() == _DIT_CONFIG
            and (folder / _DIT_INDEX).is_file())


def _prepare_transformer(source, target):
    """Write the CPU loader's BF16 conversion once, only in fresh installer staging."""
    import torch
    from safetensors import safe_open
    from safetensors.torch import save_file
    if not _reviewed_transformer(source):
        raise ValueError("Unsupported MiniMax audio transformer for BF16 preparation")
    index = json.loads((source / _DIT_INDEX).read_text(encoding="utf-8"))
    weights = index["weight_map"]
    paths = {p.name: p for p in source.glob("*.safetensors") if p.is_file() and not p.is_symlink()}
    if not paths or set(weights.values()) != paths.keys():
        raise ValueError("Incomplete MiniMax audio transformer")
    target.mkdir()
    shutil.copy2(source / "config.json", target / "config.json")
    total = 0
    for name, path in paths.items():
        with safe_open(path, framework="pt", device="cpu", backend="pread") as handle:
            if set(handle.keys()) != {k for k, v in weights.items() if v == name}:
                raise ValueError("Invalid MiniMax audio transformer index")
            tensors = {}
            for key in handle.offset_keys():
                tensor = handle.get_tensor(key)
                if tensor.dtype not in (torch.float32, torch.bfloat16):
                    raise ValueError("Unexpected MiniMax audio transformer precision")
                tensors[key] = tensor.to(torch.bfloat16)
                total += tensors[key].nbytes
            save_file(tensors, target / name, metadata=handle.metadata())
            del tensors
    index["metadata"] = {**index.get("metadata", {}), "total_size": total}
    (target / _DIT_INDEX).write_text(json.dumps(index, indent=2), encoding="utf-8")


_ORIGINAL_CACHE = ".openstudio-bf16-v1"


def prepared_minimax_transformer(root):
    """Reject stale conversions, including files changed since installation."""
    from ai_execution_policy import model_storage_identity
    cache = root / _ORIGINAL_CACHE
    try:
        record = json.loads((cache / "identity.json").read_text(encoding="utf-8"))
        if record == {"source": model_storage_identity(root / "transformer"),
                      "prepared": model_storage_identity(cache / "transformer")}:
            return cache / "transformer"
    except (OSError, ValueError):
        pass
    return None


def prepare_minimax_original(root):
    """Build an optional BF16 sidecar in managed staging without changing Original."""
    import tempfile
    from ai_execution_policy import model_storage_identity
    source = root / "transformer"
    cache = root / _ORIGINAL_CACHE
    if cache.exists() or not _reviewed_transformer(source) or shutil.disk_usage(root).free < 8 * 1024**3:
        return False
    identity = model_storage_identity(source)
    with tempfile.TemporaryDirectory(dir=root, prefix=".prepare-") as scratch:
        staging = Path(scratch) / "ready"
        staging.mkdir()
        _prepare_transformer(source, staging / "transformer")
        if model_storage_identity(source) != identity:
            raise ValueError("Original transformer changed during preparation.")
        record = {"source": identity, "prepared": model_storage_identity(staging / "transformer")}
        (staging / "identity.json").write_text(json.dumps(record), encoding="utf-8")
        staging.rename(cache)
    return True


def mapped_minimax_transformer(folder, store):
    import torch
    from accelerate import init_empty_weights
    from diffusers import MiniMaxMusic3Transformer1DModel
    from safetensors import safe_open
    if not _reviewed_transformer(folder):
        return None
    for path in folder.glob("*.safetensors"):
        with safe_open(path, framework="pt", device="cpu", backend="pread") as handle:
            if any(handle.get_slice(key).get_dtype() != "BF16" for key in handle.keys()):
                return None
    with init_empty_weights(include_buffers=False):
        model = MiniMaxMusic3Transformer1DModel.from_config(
            MiniMaxMusic3Transformer1DModel.load_config(str(folder), local_files_only=True))
    model.load_state_dict(_mapped_shards(folder, _DIT_INDEX, store), strict=True, assign=True)
    return model.requires_grad_(False).eval()


def requested_variant(params):
    value = params.get("modelVariant", "original")
    if value not in {"original", "int8"}:
        raise ValueError("Unknown model version. Choose Original or INT8 in the model selector.")
    return value


def variant_root(model):
    if model not in MODELS:
        raise ValueError("Unsupported quantized model.")
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share"))
    return base / "OpenStudio/models" / (model + "-int8")


def validate_variant(root, model):
    root = Path(root)
    marker = root / MARKER
    if not marker.is_file() or marker.stat().st_size > 65536:
        raise ValueError("INT8 is not installed for this model. Download and prepare it in AI Runtime Setup.")
    record = json.loads(marker.read_text(encoding="utf-8"))
    component = "language_model" if model == "minimax-music-3" else "transformer"
    if (record.get("schemaVersion") != 1 or record.get("modelId") != model
            or record.get("variant") != "int8" or record.get("component") != component):
        raise ValueError("INT8 snapshot does not match the selected model. Repair it in AI Runtime Setup.")
    config = json.loads((root / component / "config.json").read_text(encoding="utf-8"))
    quant = config.get("quantization_config", {})
    if quant.get("quant_method") != "bitsandbytes" or not quant.get("load_in_8bit"):
        raise ValueError("The installed INT8 component is not a serialized 8-bit checkpoint.")
    if not any((root / component).glob("*.safetensors")):
        raise ValueError("The installed INT8 weights are missing.")
    validate_snapshot(root, model)
    return record


def validate_snapshot(root, model):
    index = "modular_model_index.json" if model == "minimax-music-3" else "model_index.json"
    for relative in (index, "tokenizer/tokenizer_config.json", "scheduler/scheduler_config.json"):
        if not (root / relative).is_file():
            raise ValueError(f"Incomplete model snapshot: missing {relative}.")
    for component in COMPONENTS[model]:
        folder = root / component
        if not (folder / "config.json").is_file() or not any(folder.glob("*.safetensors")):
            raise ValueError(f"Incomplete model snapshot: missing {component} weights or configuration.")
        for shard_index in folder.glob("*.index.json"):
            shards = json.loads(shard_index.read_text(encoding="utf-8"))["weight_map"]
            for filename in set(shards.values()):
                path = (folder / filename).resolve()
                if not path.is_relative_to(folder.resolve()) or not path.is_file():
                    raise ValueError(f"Incomplete model snapshot: missing {component} shard.")


def require_int8_device(torch):
    from importlib.metadata import version
    if not torch.cuda.is_available() or torch.version.hip:
        raise ValueError("This INT8 version currently requires an NVIDIA CUDA GPU. Choose Original on this device.")
    if version("bitsandbytes") != BITSANDBYTES_VERSION:
        raise ValueError("Install the INT8 runtime from AI Runtime Setup before using this version.")


def prepare_int8(source: Path, destination: Path, model: str):
    """Save and reload an actual quantized checkpoint; never modify the source."""
    import torch
    require_int8_device(torch)
    torch.set_num_threads(4)
    source, destination = source.resolve(), destination.resolve()
    if model not in MODELS or destination.exists() or source == destination or source in destination.parents:
        raise ValueError("INT8 preparation requires a new staging folder outside the original snapshot.")
    from prepare_diffusers_audio import report_progress
    if (source / MARKER).is_file():
        validate_variant(source, model)
        report_progress("Importing saved INT8 version")
        if model == "minimax-music-3" and torch.cuda.is_bf16_supported() and can_map_minimax_int8(source) and _reviewed_transformer(source / "transformer"):
            shutil.copytree(source, destination, ignore=lambda path, names:
                            {"transformer"} if Path(path) == source else set())
            _prepare_transformer(source / "transformer", destination / "transformer")
        else:
            shutil.copytree(source, destination)
        validate_variant(destination, model)
        return
    validate_snapshot(source, model)
    component = "language_model" if model == "minimax-music-3" else "transformer"
    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    if model == "minimax-music-3":
        from transformers import AutoModelForCausalLM, BitsAndBytesConfig
        cls = AutoModelForCausalLM
    else:
        from diffusers import AceStepTransformer1DModel, StableAudio3DiTModel, BitsAndBytesConfig
        cls = AceStepTransformer1DModel if model == "ace-step-v15-xl-turbo" else StableAudio3DiTModel
    report_progress("Preparing INT8 weights (one-time conversion)")
    config = BitsAndBytesConfig(load_in_8bit=True,
        **({"llm_int8_skip_modules": []} if model == "minimax-music-3" else {}))
    quantized = cls.from_pretrained(str(source / component), torch_dtype=dtype,
        quantization_config=config, device_map={"": "cuda:0"}, local_files_only=True)
    destination.mkdir(parents=True)
    quantized.save_pretrained(str(destination / component), safe_serialization=True, max_shard_size="2GB")
    del quantized
    gc.collect()
    torch.cuda.empty_cache()
    report_progress("Verifying saved INT8 weights")
    restored = cls.from_pretrained(str(destination / component), torch_dtype=dtype,
                                  device_map={"": "cuda:0"}, local_files_only=True)
    import bitsandbytes as bnb
    count = sum(isinstance(module, bnb.nn.Linear8bitLt) for module in restored.modules())
    if count == 0:
        raise RuntimeError("Reloaded checkpoint has no INT8 layers; setup stopped.")
    del restored
    gc.collect()
    torch.cuda.empty_cache()
    report_progress("Preparing shared model components")
    for item in source.iterdir():
        if item.name == component or item.name.startswith(".") or item.name == MARKER:
            continue
        target = destination / item.name
        # Copy, not symlink: the installed variant survives removal of a source
        # download cache or an imported folder on removable storage.
        if (model == "minimax-music-3" and item.name == "transformer" and dtype == torch.bfloat16
                and can_map_minimax_int8(destination) and _reviewed_transformer(item)):
            report_progress("Preparing MiniMax audio transformer for direct loading")
            _prepare_transformer(item, target)
        elif item.is_dir():
            shutil.copytree(item, target)
        elif item.is_file():
            shutil.copy2(item, target)
    record = {"schemaVersion": 1, "modelId": model, "variant": "int8", "component": component,
              "bitsandbytes": BITSANDBYTES_VERSION, "quantizedLayers": count,
              "source": "official weights; quantized locally", "subjectiveAudioQuality": "not_asserted"}
    (destination / MARKER).write_text(json.dumps(record, indent=2), encoding="utf-8")
    validate_variant(destination, model)
    report_progress("INT8 version ready")

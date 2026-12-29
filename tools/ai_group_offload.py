"""One owner per model for native Diffusers block offload and disk backing.

Disk paths are private to a load and component, even for equal-shaped models.
Closing retires the supplied models; callers reload before changing placement.
"""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import threading
import uuid

from ai_memory_manager import GIB, module_weight_bytes


def _remove_owned(directory, root):
    if directory.is_symlink() or directory.resolve().parent != root.resolve():
        raise ValueError("Offload cache escaped its owned root")
    paths = list(directory.rglob("*"))
    if any(p.is_symlink() or not p.resolve().is_relative_to(directory.resolve()) for p in paths):
        raise ValueError("Refusing symlinks in an offload workspace")
    for path in sorted(paths, key=lambda p: len(p.parts), reverse=True):
        if path.name == ".owner.json" and path.parent == directory:
            continue
        path.rmdir() if path.is_dir() else path.unlink()
    (directory/".owner.json").unlink()
    directory.rmdir()


def cleanup_stale(root):
    import psutil
    if not root.is_dir():
        return
    for directory in root.glob("load-*"):
        if directory.is_symlink() or not re.fullmatch(r"load-[a-f0-9]{32}", directory.name):
            continue
        try:
            owner = json.loads((directory/".owner.json").read_text())
            if owner.get("kind") != "openstudio-group-store-v1":
                continue
            try:
                live = abs(psutil.Process(owner["pid"]).create_time() - owner["processBirth"]) < .01
            except psutil.NoSuchProcess:
                live = False
            if not live:
                _remove_owned(directory, root)
        except (OSError, ValueError, KeyError, psutil.AccessDenied):
            continue


class GroupPlacement:
    def __init__(self, components, device, *, disk=False, identity="", root=None,
                 quota_bytes=64*GIB, use_stream=False, group_size=1, disk_backend="mapped", checkpoint=None):
        import torch
        from diffusers.hooks.group_offloading import apply_group_offloading
        if group_size < 1 or group_size > 8:
            raise ValueError("Group size must be between one and eight blocks")
        if use_stream and group_size != 1:
            raise ValueError("Stream prefetch requires exactly one block per group")
        if disk and use_stream:
            raise ValueError("Disk prefetch is not yet qualified; use synchronous disk groups")
        if disk_backend not in {"native", "mapped"}:
            raise ValueError("Unknown disk group implementation")
        self.components = dict(components)
        self.token = uuid.uuid4().hex
        self.directory = None
        self.active = 0
        self.lock = threading.RLock()
        self.closed = False
        self.owner_models = []
        self.mapped_groups = []
        seen = set()
        for name, model in self.components.items():
            if not re.fullmatch(r"[a-zA-Z0-9_-]+", name):
                raise ValueError("Invalid offload component identity")
            for child in model.modules():
                registry = getattr(child, "_diffusers_hook", None)
                if (hasattr(child, "_hf_hook") or getattr(registry, "hooks", {})
                        or hasattr(child, "_openstudio_group_owner") or getattr(child, "_openstudio_group_retired", False)):
                    raise ValueError("Group placement needs components without another hook owner")
            aliases = set()
            tensors = list(model.named_parameters(remove_duplicate=False)) + list(model.named_buffers(remove_duplicate=False))
            for _, value in tensors:
                storage = value.untyped_storage()
                key = (str(value.device), storage.data_ptr(), storage.nbytes()) if value.numel() else ("empty", id(value))
                if key in aliases or key in seen:
                    raise ValueError("Cross-group tied parameters need a model-specific adapter")
                aliases.add(key)
            seen.update(aliases)
        if checkpoint is not None and (not disk or disk_backend != "mapped" or len(self.components) != 1):
            raise ValueError("Direct checkpoint groups require a single mapped component.")
        if disk and checkpoint is None:
            if not re.fullmatch(r"[a-f0-9]{64}", identity):
                raise ValueError("Disk placement requires a checkpoint identity")
            from ai_disk_store import cache_root
            from filelock import FileLock
            import psutil
            self.root = Path(root or cache_root()/"groups").resolve()
            self.root.mkdir(parents=True, exist_ok=True)
            reservation = module_weight_bytes(self.components.values()) + sum(
                8192 for model in self.components.values() for _ in model.modules()) + 1024**2
            with FileLock(str(self.root/"quota.lock")):
                cleanup_stale(self.root)
                occupied = 0
                for marker in self.root.glob("load-*/.owner.json"):
                    if marker.parent.is_symlink():
                        continue
                    try:
                        record = json.loads(marker.read_text())
                        occupied += max(0, int(record.get("reservedBytes", quota_bytes)))
                    except (OSError, ValueError, TypeError):
                        raise RuntimeError("An unreadable offload reservation prevents safe quota admission") from None
                if occupied + reservation > quota_bytes or shutil.disk_usage(self.root).free < reservation + 3*GIB:
                    raise RuntimeError("Insufficient offload quota or disk headroom")
                self.directory = self.root/("load-"+self.token)
                self.directory.mkdir()
                (self.directory/".owner.json").write_text(json.dumps({"kind":"openstudio-group-store-v1",
                    "pid":os.getpid(),"processBirth":psutil.Process().create_time(),
                    "modelIdentity":identity,"reservedBytes":reservation}), encoding="utf-8")
        try:
            for name, model in self.components.items():
                model._openstudio_group_owner = self.token
                self.owner_models.append(model)
                directory = self.directory/name if self.directory else None
                if disk and disk_backend == "mapped":
                    self.mapped_groups.append(MappedGroups(model, device, directory, group_size, checkpoint))
                else:
                    apply_group_offloading(model, onload_device=torch.device(device), offload_device=torch.device("cpu"),
                        offload_type="block_level", num_blocks_per_group=group_size, use_stream=use_stream,
                        low_cpu_mem_usage=use_stream, offload_to_disk_path=str(directory) if directory else None)
        except BaseException:
            self.close()
            raise

    @contextmanager
    def lease(self):
        with self.lock:
            if self.closed:
                raise RuntimeError("Offload owner has been retired")
            self.active += 1
        try:
            yield
        finally:
            with self.lock:
                self.active -= 1
                if self.active == 0:
                    for groups in self.mapped_groups:
                        groups.release_cached()

    def close(self):
        with self.lock:
            if self.closed:
                return
            if self.active:
                raise RuntimeError("Cannot retire offload storage during an active request")
            for groups in self.mapped_groups:
                groups.close()
            self.mapped_groups.clear()
            for model in self.owner_models:
                for child in model.modules():
                    registry = getattr(child, "_diffusers_hook", None)
                    if registry:
                        for key in ("lazy_prefetch_group_offloading", "group_offloading"):
                            registry.remove_hook(key, recurse=False)
                if getattr(model, "_openstudio_group_owner", None) == self.token:
                    del model._openstudio_group_owner
                model._openstudio_group_retired = True
            if self.directory is not None:
                _remove_owned(self.directory, self.root)
                self.directory = None
            self.closed = True


class AceMetalPlacement:
    """Stage original, CPU-mapped ACE weights. Keep only budgeted DiT layers.

    The pipeline calls text embeddings and VAE encode/decode directly. Move the
    whole active component, and restore the original CPU views without copying
    GPU data back. Synchronize before releasing a stage to bound queued work.
    """
    def __init__(self, pipe, root, resident_layers):
        self.root = root
        self.pipe = pipe
        self.resident_layers = resident_layers
        self._active = False

    def close(self):
        if self._active:
            raise RuntimeError("Cannot retire ACE-Step during generation")
        self.pipe = None

    @staticmethod
    def _index(folder, opened):
        import fcntl
        lookup = {}
        for path in sorted(folder.glob("*.safetensors")):
            file = opened.enter_context(path.open("rb", buffering=0))
            fcntl.fcntl(file, fcntl.F_NOCACHE, 1)
            size = int.from_bytes(file.read(8), "little")
            if not 0 < size < 16 * 1024 * 1024:
                raise ValueError("Invalid ACE-Step header")
            payload = os.fstat(file.fileno()).st_size - 8 - size
            header = json.loads(file.read(size))
            if not isinstance(header, dict):
                raise ValueError("Invalid ACE-Step weight index")
            for name, desc in header.items():
                if name == "__metadata__":
                    continue
                offsets = desc.get("data_offsets") if isinstance(desc, dict) else None
                if (name in lookup or not isinstance(offsets, list) or len(offsets) != 2
                        or not all(type(value) is int for value in offsets)
                        or not 0 <= offsets[0] < offsets[1] <= payload):
                    raise ValueError("Invalid ACE-Step tensor offsets")
                begin, end = offsets
                lookup[name] = file, 8 + size + begin, end - begin, desc
        return lookup

    @contextmanager
    def _reader(self):
        # macOS file readahead can evict other processes even when only one
        # layer lives on Metal. Read into one scratch buffer. The synchronous
        # transfer must finish before its storage is reused.
        import torch
        from contextlib import ExitStack
        with ExitStack() as opened:
            weights = {}
            largest = 0
            for component in ("transformer", "text_encoder", "condition_encoder", "vae"):
                lookup = self._index(self.root / component, opened)
                for name, tensor in getattr(self.pipe, component).named_parameters():
                    if name not in lookup:
                        raise ValueError(f"Missing ACE-Step parameter in {component}: {name}")
                    file, offset, size, desc = lookup[name]
                    if (tensor.dtype != torch.bfloat16 or desc.get("dtype") != "BF16"
                            or list(tensor.shape) != desc.get("shape") or tensor.nbytes != size):
                        raise ValueError("Invalid ACE-Step layer weights")
                    weights[id(tensor)] = file, offset, size
                    largest = max(largest, size)
            buf = bytearray(largest)

            def read(tensor):
                if id(tensor) not in weights:
                    return tensor.detach().to("mps")
                file, offset, size = weights[id(tensor)]
                file.seek(offset)
                if file.readinto(memoryview(buf)[:size]) != size:
                    raise OSError("Incomplete ACE-Step layer")
                return torch.frombuffer(buf, dtype=tensor.dtype, count=tensor.numel()).view_as(tensor).to("mps")

            yield read

    @contextmanager
    def lease(self):
        if self._active or self.pipe is None:
            raise RuntimeError("ACE-Step Metal placement unavailable")
        with self._reader() as read, self._run(read):
            yield

    @contextmanager
    def _run(self, read):
        import torch
        pipe = self.pipe
        current = None
        stage, block, hooks = [], [], []

        def install(module, saved, skip_layers=False):
            for items in (module.named_parameters(), module.named_buffers()):
                for name, tensor in items:
                    if skip_layers and name.startswith("layers."):
                        continue
                    source = tensor.detach()
                    saved.append((tensor, source))
                    tensor.data = read(tensor)

        def restore(saved):
            while saved:
                tensor, source = saved.pop()
                tensor.data = source

        def activate(module, _args=None):
            nonlocal current
            if module is pipe.vae.encoder or module is pipe.vae.decoder:
                module = pipe.vae
            if current is module:
                return
            if current is not None:
                torch.mps.synchronize()
                restore(stage)
                torch.mps.empty_cache()
            current = module
            install(module, stage, skip_layers=module is pipe.transformer)
            if module is pipe.transformer:
                for layer in list(module.layers)[:self.resident_layers]:
                    install(layer, stage)

        def enter_layer(layer, _args):
            install(layer, block)

        def leave_layer(_layer, _args, _output):
            torch.mps.synchronize()
            restore(block)

        self._active = True
        try:
            activate(pipe.text_encoder)
            for module in (pipe.text_encoder, pipe.condition_encoder, pipe.transformer,
                           pipe.vae.encoder, pipe.vae.decoder):
                hooks.append(module.register_forward_pre_hook(activate))
            for layer in list(pipe.transformer.layers)[self.resident_layers:]:
                hooks.append(layer.register_forward_pre_hook(enter_layer))
                hooks.append(layer.register_forward_hook(leave_layer))
            yield
        finally:
            for hook in hooks:
                hook.remove()
            try:
                torch.mps.synchronize()
            finally:
                restore(block)
                restore(stage)
                self._active = False
                torch.mps.empty_cache()


class MappedGroups:
    """Bounded synchronous transfers from immutable app-owned weight backing.

    The disk file contains authoritative weights. By default the current block and
    root residual parameters are staged; post-forward restores file references
    without a GPU-to-CPU weight copy. No direct VAE encode/decode adapter exists.
    """
    def __init__(self, model, device, directory, group_size, checkpoint=None):
        import torch
        from ai_disk_store import DiskWeightStore
        # Archive this component only, in its already-reserved private folder.
        self.handles, self.groups = [], []
        self.cache_budget = 0
        self.cached = {}
        self.cached_bytes = 0
        self.upload_bytes = 0
        self.store = None
        lists = [child for child in model.children() if isinstance(child, (torch.nn.ModuleList, torch.nn.Sequential))]
        if not lists:
            raise ValueError("Mapped block placement requires an explicit block list")
        self.store = checkpoint if checkpoint is not None else DiskWeightStore([model], root=directory)
        self.device = torch.device(device)
        try:
            seen = set()
            for blocks in lists:
                for start in range(0, len(blocks), group_size):
                    members = list(blocks[start:start+group_size])
                    parameters = [value for member in members for value in member.parameters()]
                    buffers = [value for member in members for value in member.buffers()]
                    seen.update(id(value) for value in parameters + buffers)
                    self._attach(members[0], members[-1], parameters, buffers)
            self._attach(model, model, [value for value in model.parameters() if id(value) not in seen],
                         [value for value in model.buffers() if id(value) not in seen])
        except BaseException:
            self.close()
            raise

    def begin_request(self, available, reserve):
        # ACE keeps its conditioning components on the GPU. Budget after
        # placement, preserving headroom for the root and a streaming group.
        self.release_cached()
        self.upload_bytes = 0
        sizes = [sum(source.nbytes for values in group for _, source in values)
                 for group in self.groups]
        self.cache_budget = max(0, (available or 0) - reserve - sizes[-1] - max(sizes[:-1], default=0))

    def release_cached(self):
        for weights, buffers in self.cached.values():
            for value, source in weights + buffers:
                value.data = source
        self.cached.clear()
        if self.cached_bytes and self.device.type == "cuda":
            import torch
            torch.cuda.empty_cache()
        self.cached_bytes = 0
        self.cache_budget = 0

    def _attach(self, first, last, parameters, buffers):
        import torch
        weights = [(value, value.detach()) for value in parameters]
        other = [(value, value.detach()) for value in buffers]
        group = (weights, other)
        key = len(self.groups)
        size = sum(source.nbytes for _, source in weights + other)
        self.groups.append(group)

        def before(_module, _args):
            if key in self.cached:
                return
            for value, source in weights:
                staging = torch.empty_like(source, device="cpu")
                self.store.read_into(value, staging)
                value.data = staging.to(self.device)
            for value, source in other:
                value.data = source.to(self.device)
            self.upload_bytes += size
            if size and size <= self.cache_budget - self.cached_bytes:
                self.cached[key] = group
                self.cached_bytes += size

        def after(_module, _args, _output):
            if key in self.cached:
                return
            for value, source in weights + other:
                value.data = source

        self.handles.append(first.register_forward_pre_hook(before))
        self.handles.append(last.register_forward_hook(after, always_call=True))

    def close(self):
        for handle in self.handles:
            handle.remove()
        self.handles.clear()
        self.release_cached()
        for weights, buffers in self.groups:
            for value, source in weights + buffers:
                value.data = source
        self.groups.clear()
        if self.store is not None:
            self.store.close()
            self.store = None


def owned_group_request(method):
    from functools import wraps
    @wraps(method)
    def run(self, *args, **kwargs):
        owner = getattr(self, "_group_owner", None)
        if owner is None:
            return method(self, *args, **kwargs)
        with owner.lease():
            return method(self, *args, **kwargs)
    return run

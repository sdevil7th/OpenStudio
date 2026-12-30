"""App-owned, quota-bounded immutable weight backing for inference offload.

Checkpoint files are never modified. Stores belong to one worker process and
are removed on close, or reclaimed after a terminated worker has exited.
"""
from __future__ import annotations

import gc
import json
import os
from pathlib import Path
import shutil
import tempfile

GIB = 1024**3
STREAM_CHUNK_BYTES = 8 * 1024**2


def _stream_bf16_weights(folder, output, targets):
    """Copy validated safetensors into the bank without materializing a tensor.

    Even a small slice can allocate the whole tensor on the Windows pread
    backend. Use safetensors for layout validation and its physical key order,
    then copy the contiguous payload through a single bounded buffer.
    """
    from safetensors import safe_open
    index = folder / "model.safetensors.index.json"
    if index.stat().st_size > 1024**2:
        raise ValueError("Oversized language model shard index")
    shards = json.loads(index.read_text(encoding="utf-8"))["weight_map"]
    if not isinstance(shards, dict) or shards.keys() != targets.keys():
        raise ValueError("Language model checkpoint does not match the expected parameters")
    # Only open actual local children. Never resolve paths supplied by the index.
    paths = {p.name: p for p in folder.glob("*.safetensors") if p.is_file() and not p.is_symlink()}
    if set(shards.values()) != paths.keys():
        raise ValueError("Unexpected or missing language model shards")
    buffer = memoryview(bytearray(STREAM_CHUNK_BYTES))
    for filename, path in sorted(paths.items()):
        with path.open("rb", buffering=0) as source:
            prefix = source.read(8)
            length = int.from_bytes(prefix, "little")
            if len(prefix) != 8 or not 2 <= length <= 16 * 1024**2:
                raise ValueError("Invalid language model shard header")
            source.seek(8 + length)
            with safe_open(str(path), framework="pt", device="cpu", backend="pread") as shard:
                names = shard.offset_keys()
                if set(names) != {k for k, v in shards.items() if v == filename}:
                    raise ValueError("Language model shard keys disagree with the index")
                for name in names:
                    tensor = shard.get_slice(name)
                    offset, shape, remaining = targets[name]
                    if tensor.get_dtype() != "BF16" or tuple(tensor.get_shape()) != tuple(shape):
                        raise ValueError(f"Unexpected language model dtype or shape for {name}")
                    output.seek(offset)
                    while remaining:
                        count = source.readinto(buffer[:remaining])
                        if not count or output.write(buffer[:count]) != count:
                            raise OSError(f"Incomplete language model transfer for {name}")
                        remaining -= count
            if source.read(1):
                raise ValueError("Unexpected trailing language model data")


def cache_root() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache"))
    return (base / "OpenStudio" / "ai-offload").resolve()


def _remove_owned_directory(directory: Path, root: Path):
    # Deliberately no recursive delete: only these two owned files may exist.
    if directory.is_symlink() or directory.resolve().parent != root.resolve():
        raise ValueError("Offload cleanup escaped its owned cache directory.")
    for name in ("weights.bin", "owner.json"):
        (directory / name).unlink(missing_ok=True)
    directory.rmdir()


def cleanup_stale_stores(root: Path | None = None):
    import psutil
    root = (root or cache_root()).resolve()
    if not root.is_dir():
        return
    for directory in root.glob("worker-*"):
        if directory.is_symlink() or not directory.is_dir():
            continue
        try:
            owner = json.loads((directory / "owner.json").read_text(encoding="utf-8"))
            pid = int(owner["pid"])
            live = psutil.pid_exists(pid)
            if live and "processBirth" in owner:
                try:
                    live = abs(psutil.Process(pid).create_time()-float(owner["processBirth"])) < .01
                except psutil.NoSuchProcess:
                    live = False
            if owner.get("kind") == "openstudio-weight-store" and not live:
                _remove_owned_directory(directory, root)
        except (OSError, ValueError, TypeError, KeyError, psutil.AccessDenied):
            # An incomplete/foreign directory is not authorization to delete it.
            continue


class DiskWeightStore:
    """Replace CPU parameter storage with read-only-in-use file mappings.

    Closing invalidates the supplied model weights, just like unloading a
    session. No quantization or dtype conversion is performed.
    """
    def __init__(self, modules, *, root: Path | None = None, quota_bytes: int = 64*GIB,
                 allow_device: bool = False, stream_from: Path | None = None):
        import torch
        self.root = (root or cache_root()).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        cleanup_stale_stores(self.root)
        self.bindings = []
        self.mapping = None
        self.reader = None
        self.offsets = {}
        self.directory = None
        modules = list(modules)
        # BNB keeps aliases outside registered parameters. Rebind them as each
        # parameter is archived, otherwise the original GPU allocation survives.
        self.aliases = {}
        if allow_device:
            for module in modules:
                for child in module.modules():
                    weight, state = getattr(child, "weight", None), getattr(child, "state", None)
                    if state is not None and hasattr(weight, "CB"):
                        self.aliases[id(weight)] = (weight, state)
        seen = set()
        size = 0
        targets = {}
        if stream_from is not None and (len(modules) != 1 or allow_device):
            raise ValueError("Streaming requires a single empty CPU model")
        for module in modules:
            for name, value in module.named_parameters(remove_duplicate=stream_from is None):
                if id(value) in seen:
                    if stream_from is not None:
                        raise ValueError("Streaming does not support tied parameters")
                    continue
                seen.add(id(value))
                size = (size + 63) // 64 * 64
                if stream_from is not None:
                    if not value.is_meta or value.dtype != torch.bfloat16 or not value.is_contiguous():
                        raise ValueError("Streaming requires uninitialized BF16 parameters")
                    targets[name] = (size, value.shape, value.numel() * value.element_size())
                elif (value.device.type != "cpu" and not allow_device) or value.is_quantized or not value.is_contiguous():
                    raise ValueError("Disk backing requires contiguous, unquantized CPU parameters.")
                self.bindings.append((value, size, value.shape, value.dtype, value.numel()))
                size += value.numel() * value.element_size()
        self.bytes = size
        occupied = sum(path.stat().st_size for path in self.root.glob("worker-*/weights.bin") if not path.is_symlink())
        if size + occupied > quota_bytes or shutil.disk_usage(self.root).free < size + 3*GIB:
            raise RuntimeError("Not enough app-cache quota or free disk space for immutable weight offload.")
        self.directory = Path(tempfile.mkdtemp(prefix=f"worker-{os.getpid()}-", dir=self.root)).resolve()
        import psutil
        try:
            (self.directory / "owner.json").write_text(json.dumps({"kind": "openstudio-weight-store",
                "pid": os.getpid(), "processBirth":psutil.Process().create_time(), "bytes": size}), encoding="utf-8")
            with (self.directory / "weights.bin").open("w+b", buffering=0) as output:
                output.truncate(size)
                if stream_from is not None:
                    _stream_bf16_weights(stream_from, output, targets)
                # This app-owned file is immutable during inference. A shared
                # mapping avoids reserving a model-sized Windows pagefile
                # commitment for private copy-on-write pages we never modify.
                self.mapping = torch.from_file(str(self.directory / "weights.bin"), shared=True,
                                               size=size, dtype=torch.uint8)
                names = iter(targets)
                for i, (value, offset, shape, dtype, count) in enumerate(self.bindings):
                    if stream_from is None:
                        output.seek(offset)
                        value.detach().cpu().view(-1).view(torch.uint8).numpy().tofile(output)
                    else:
                        # Meta parameters cannot accept CPU storage via .data.
                        parent, _, key = next(names).rpartition(".")
                        value = torch.nn.Parameter(torch.empty(0, dtype=dtype), requires_grad=False)
                        modules[0].get_submodule(parent).register_parameter(key, value)
                        self.bindings[i] = (value, offset, shape, dtype, count)
                    self.offsets[id(value)] = (offset, count * value.element_size())
                    value.data = self.mapping.narrow(0, offset, count * value.element_size()).view(dtype).view(shape)
                    self._rebind_aliases(value)
                # Complete this component's writes before loading the next.
                # Dirty file-cache pages otherwise overlap the next conversion
                # peak on low-RAM Windows hosts.
                os.fsync(output.fileno())
            self.reader = (self.directory / "weights.bin").open("rb", buffering=0)
        except BaseException:
            self.close()
            raise

    def _rebind_aliases(self, parameter):
        if id(parameter) in self.aliases:
            weight, state = self.aliases[id(parameter)]
            if weight.CB is not None:
                weight.CB = weight.data
            if state.CB is not None:
                state.CB = weight.data

    def __del__(self):
        # Constructor failures after archiving must not leave a live-process
        # cache indefinitely. Quota checks happen before a directory exists.
        if getattr(self, "directory", None) is not None:
            try:
                self.close()
            except (OSError, RuntimeError, ImportError):
                pass  # A terminated worker's owned cache is reclaimed next load.

    def read_into(self, parameter, destination):
        """Read into a bounded staging tensor without faulting the full mapping.

        Mapping all streamed layers into the working set competes with WDDM's
        host allocations. Direct file reads keep only the caller's staging
        buffers resident. The OS can reclaim its ordinary file cache.
        """
        import torch
        offset, size = self.offsets[id(parameter)]
        if destination.device.type != "cpu" or not destination.is_contiguous():
            raise ValueError("Disk reads require a contiguous CPU staging tensor.")
        if destination.numel() * destination.element_size() != size or destination.dtype != parameter.dtype:
            raise ValueError("Disk staging tensor does not match the stored parameter.")
        target = memoryview(destination.detach().view(-1).view(torch.uint8).numpy())
        self.reader.seek(offset)
        read = 0
        while read < size:
            count = self.reader.readinto(target[read:])
            if not count:
                raise OSError("Immutable weight store was truncated during inference.")
            read += count

    def move_module(self, module, device):
        import torch
        for value in module.parameters():
            # One parameter-sized temporary; never materialize a second model.
            source = torch.empty_like(value, device="cpu")
            self.read_into(value, source)
            value.data = source.to(device)
            self._rebind_aliases(value)
        for child in module.modules():
            for name, value in child._buffers.items():
                if value is not None:
                    child._buffers[name] = value.to(device)

    def close(self):
        import torch
        if self.reader is not None:
            self.reader.close()
            self.reader = None
        for value, _, _, dtype, _ in self.bindings:
            if not value.is_meta:
                value.data = torch.empty(0, dtype=dtype)
        for weight, state in self.aliases.values():
            weight.CB = None
            state.CB = None
        self.bindings.clear()
        self.offsets.clear()
        self.aliases.clear()
        self.mapping = None
        gc.collect()
        if self.directory is not None:
            _remove_owned_directory(self.directory, self.root)
            self.directory = None


class DiskWeightBank:
    """Archive components immediately after loading, retaining one placement owner.

    Each file has its own immutable mapping. Parameter identity resolves reads
    to the right file, so equally shaped components cannot exchange weights.
    Closing retires every supplied model, like DiskWeightStore.close().
    """
    def __init__(self, *, root=None):
        self.root = root
        self.stores = []
        self.offsets = {}
        self.by_parameter = {}
        self.bytes = 0

    def add(self, model, *, allow_device=False, stream_from=None):
        parameters = list(model.parameters())
        if any(id(value) in self.by_parameter for value in parameters):
            raise ValueError("Cross-component tied parameters require a specific storage adapter")
        store = DiskWeightStore([model], root=self.root, allow_device=allow_device, stream_from=stream_from)
        self.stores.append(store)
        self.offsets.update(store.offsets)
        self.by_parameter.update(dict.fromkeys(store.offsets, store))
        self.bytes += store.bytes
        if allow_device:
            # Archiving parameters must also retire registered device buffers
            # before another component or inference stage receives the budget.
            model.to("cpu")

    def read_into(self, parameter, destination):
        self.by_parameter[id(parameter)].read_into(parameter, destination)

    def move_module(self, module, device):
        import torch
        for value in module.parameters():
            staging = torch.empty_like(value, device="cpu")
            self.read_into(value, staging)
            value.data = staging.to(device)
        for child in module.modules():
            for name, value in child._buffers.items():
                if value is not None:
                    child._buffers[name] = value.to(device)

    def close(self):
        for store in self.stores:
            store.close()
        self.stores.clear()
        self.offsets.clear()
        self.by_parameter.clear()

"""Isolated, scratch-backed MLX/Metal stage for the pinned MiniMax benchmark.

All intermediate files belong to one TemporaryDirectory. No persistent
packed weights or generated audio are accepted as inference inputs.
"""

import gc
import mmap
import os
import shutil
import time
from bisect import insort
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import mlx.core as mx
import numpy as np
import psutil
import torch

if __package__:
    from . import minimax_metal_encode as gpu
    from . import minimax_metal_flow as fp32
    from . import minimax_metal_pack as pack
    from . import minimax_metal_pack11 as compact
else:
    import minimax_metal_encode as gpu
    import minimax_metal_flow as fp32
    import minimax_metal_pack as pack
    import minimax_metal_pack11 as compact

GIB = 1 << 30
LANGUAGE_LIMIT = 19
FLOW_LIMIT = 21
PACKED_FLOW_LIMIT = 26


def uncached(f):
    import fcntl

    fcntl.fcntl(f, fcntl.F_NOCACHE, 1)


class Shared:
    def __init__(self, size):
        self.raw = mmap.mmap(-1, size)
        bytes_ = np.frombuffer(self.raw, dtype=np.uint8)
        self.array = mx.asarray(bytes_, copy=False)
        self.device = torch.from_dlpack(self.array, copy=False)
        if (
            self.device.device.type != "mps"
            or self.device.storage_offset() != 0
            or not np.shares_memory(bytes_, np.asarray(self.array))
        ):
            raise RuntimeError("Expected zero-copy Metal storage")


_STATS = """
#include <metal_stdlib>
using namespace metal;
kernel void frequencies(device const uchar* words, device uint* bins, constant uint& n, constant uint& width,
                        uint group [[threadgroup_position_in_grid]],
                        uint lane [[thread_position_in_threadgroup]]) {
    threadgroup atomic_uint counts[256];
    atomic_store_explicit(&counts[lane], 0u, memory_order_relaxed);
    threadgroup_barrier(mem_flags::mem_threadgroup);
    uint end = min((group + 1) * 32768u, n);
    for (uint i = group * 32768 + lane; i < end; i += 256)
        atomic_fetch_add_explicit(&counts[words[(i + 1) * width - 1]], 1u, memory_order_relaxed);
    threadgroup_barrier(mem_flags::mem_threadgroup);
    bins[group * 256 + lane] = atomic_load_explicit(&counts[lane], memory_order_relaxed);
}
kernel void compare_words(device const uint4* raw, device const uint4* decoded,
                          device atomic_uint* mismatch, uint i [[thread_position_in_grid]]) {
    if (any(raw[i] != decoded[i]))
        atomic_store_explicit(mismatch, 1u, memory_order_relaxed);
}
"""


class LayerStats:
    """Measure complete high-byte counts and compare exact word patterns on the GPU."""

    def __init__(self):
        self.lib = torch.mps.compile_shader(_STATS)

    def histogram(self, src, width=2):
        if width not in (2, 4) or src.numel() % width:
            raise ValueError("Incomplete input words")
        words = src.numel() // width
        groups = (words + 32767) // 32768
        bins = torch.empty((groups, 256), device="mps", dtype=torch.int32)
        self.lib.frequencies(
            src, bins, words, width, threads=groups * 256, group_size=256, arg_casts="int32"
        )
        counts = bins.cpu().numpy().sum(axis=0)
        if counts.sum() != words:
            raise ValueError("Layer histogram is incomplete")
        return counts

    def equal(self, src, decoded):
        if src.numel() % 16 or src.numel() != decoded.numel() * decoded.element_size():
            raise ValueError("Expected matching, aligned layers")
        mismatch = torch.zeros(1, device="mps", dtype=torch.int32)
        self.lib.compare_words(src, decoded, mismatch, threads=src.numel() // 16)
        return mismatch.item() == 0


def codebook(counts):
    """Choose by padded disk size including every exception and index."""
    order = np.argsort(counts)
    words = int(counts.sum())
    short = compact._layout(words)[-1] + words - int(counts[order[-7:]].sum())
    long = pack._patch_start(words) + 6 * (words - int(counts[order[-16:]].sum()))
    width = 7 if pack._align(short) < pack._align(long) else 16
    return order[-width:].astype(np.uint8)


def prefix_module():
    if __package__:
        from . import minimax_metal_compact
    else:
        import minimax_metal_compact
    return minimax_metal_compact


_LAYOUTS = {"12": pack.Packed, "11": compact.Packed, "flow": fp32.Packed}


def layout_id(record):
    for name, cls in _LAYOUTS.items():
        if isinstance(record, cls):
            return name
    if isinstance(record, prefix_module().Packed):
        return "prefix"
    raise ValueError("Unexpected Metal codec")


def unpack_layouts(layouts):
    def decode(name, fields):
        cls = prefix_module().Packed if name == "prefix" else _LAYOUTS[name]
        return cls(**fields)

    return {
        stage: tuple(decode(name, fields) for name, fields in rows) for stage, rows in layouts.items()
    }


def use_prefix(counts):
    order = np.sort(counts)
    words = int(counts.sum())
    short = compact._layout(words)[-1] + words - int(order[-7:].sum())
    long = pack._patch_start(words) + 6 * (words - int(order[-16:].sum()))
    return prefix_module().expected_size(counts) < min(pack._align(short), pack._align(long), words * 2)


def prepare(blocks, root, mark, *, dense=False, flow=False, entropy=False):
    """Pack into an empty, private folder and verify every reconstructed bit."""
    if shutil.disk_usage(root).free < sum(block.size for block in blocks) + GIB:
        raise RuntimeError("Insufficient space for the temporary weight files")
    t = time.monotonic()
    largest = max(block.size for block in blocks)
    width = 4 if flow else 2
    if flow:
        encoder = fp32.FlowCodec()
    else:
        encoder = gpu.Encoder()
    stats = LayerStats()
    decoders = {} if flow else {pack.Packed: pack.Decoder(), compact.Packed: compact.Decoder()}
    if entropy:
        prefix = prefix_module()
        decoders[prefix.Packed] = prefix.CompactCodec()
    raw = Shared(largest)
    compressed = Shared(largest)
    decoded = torch.empty(
        largest // width, device="mps", dtype=torch.float32 if flow else torch.bfloat16
    )
    records = []
    for i, block in enumerate(blocks):
        block.read(raw.raw)
        source = raw.device[: block.size]
        counts = stats.histogram(source, width)
        if entropy and use_prefix(counts):
            meta = decoders[prefix.Packed].encode(source, compressed.device, counts)
        else:
            if flow:
                common = np.argsort(counts)[-7:].astype(np.uint8)
            elif dense or entropy:
                common = codebook(counts)
            else:
                common = np.argsort(counts)[-16:].astype(np.uint8)
            meta = encoder.encode(source, compressed.device, common)
        decoder = encoder if flow else decoders[type(meta)]
        # Round-trip the disk data, not just the encoder's in-memory buffer.
        with (root / f"{i}.bin").open("xb", buffering=0) as f:
            uncached(f)
            if f.write(memoryview(compressed.raw)[: meta.size]) != meta.size:
                raise OSError("Incomplete packed layer")
        read_layer(root, i, compressed, meta.size)
        result = decoder.decode(compressed.device, decoded, meta)
        if not stats.equal(source, result):
            raise RuntimeError(f"Metal round-trip failed on layer {i}")
        del result
        records.append(meta)
    mark(
        "packed",
        seconds=round(time.monotonic() - t, 3),
        stage="flow" if flow else "qwen",
        layers=len(records),
        prefix=sum(layout_id(r) == "prefix" for r in records),
        compact=sum(isinstance(r, compact.Packed) for r in records),
        original=sum(b.size for b in blocks),
        packed=sum(r.size for r in records),
    )
    return records


def read_layer(root, i, buf, size, start=0):
    with (root / f"{i}.bin").open("rb", buffering=0) as f:
        uncached(f)
        if start:
            f.seek(start)
        dst = memoryview(buf.raw)[start:size]
        while dst:
            n = f.readinto(dst[: 128 << 20])
            if not n:
                raise EOFError(i)
            dst = dst[n:]


def residency(sizes, available, limit, decoded_size):
    # Leave room for two alternating input buffers, the decoded language
    # block, transient allocations and the supervisor's low-memory threshold.
    reserve = 2 * max(sizes) + decoded_size + int(2.02 * GIB)
    return max(0, min(limit, len(sizes) - 1, (available - reserve) // max(sizes)))


def placements(count, keep):
    """Spread compute between disk reads, without changing layer evaluation order."""
    if not 0 < keep < count:
        raise ValueError("Expected a mix of resident and streamed layers")
    resident = tuple(i * count // keep for i in range(keep))
    streamed = tuple(i for i in range(count) if i not in resident)
    return resident, streamed


def capacity_for_growth(available, rss, driver, recommended, swap_delta):
    """Bytes available for extra layers after transient and watchdog headroom."""
    if swap_delta > 0:
        return 0
    return max(
        0,
        min(
            available - int(2.15 * GIB),
            int(7.55 * GIB) - rss,
            int(0.76 * recommended) - driver - (448 << 20),
        ),
    )


def cache_extent(size, free, packed):
    """Read the remaining suffix from a page boundary, avoiding tiny copies."""
    if free >= size:
        return size
    if packed and free >= 64 << 20:
        return (free // (32 << 20)) * (32 << 20)
    return 0


def promotion_index(streamed, count):
    """Remove a read from a dense neighborhood while preserving the in-flight first read."""
    if len(streamed) < 2:
        return None
    # Shortest combined gap to adjacent reads, accounting for wraparound.
    return min(
        range(1, len(streamed)),
        key=lambda j: (streamed[(j + 1) % len(streamed)] - streamed[j - 1]) % count,
    )


class Stream:
    """Metal reads the same shared pages populated by the I/O thread."""

    def __init__(
        self,
        name,
        blocks,
        folder,
        mark,
        records=(),
        *,
        adaptive=False,
        host_cache=False,
        sections=False,
        tuned=False,
        bank=None,
    ):
        self.name = name
        self.mark = mark
        self.blocks = blocks
        self.language = name == "qwen"
        self.adaptive = adaptive
        self.sections = sections
        self.tuned = tuned
        self.max_resident = (104 if sections else 25 if tuned else 24) if self.language else 28
        if sections and (not self.language or len(blocks) % 4):
            raise ValueError("Expected groups of four language sections")
        self.host_cache = host_cache
        self.cached = {}
        self.host_headroom = deque(maxlen=3)
        self.host_promote = None
        self.extent = 0
        self.cache_bytes = 0
        self.cache_peak = 0
        self.headroom = deque(maxlen=3)
        self.process = psutil.Process()
        self.swap = min(psutil.swap_memory().used, int(os.environ.get("MINIMAX_INITIAL_SWAP", 1 << 63)))
        self.promote = None
        self.packed = bool(records)
        self.root = folder
        self.passes = 126 if self.language else 30
        self.meta = records
        if self.language:
            if not records:
                raise ValueError("Missing language records")
            self.decoders = {pack.Packed: pack.Decoder(), compact.Packed: compact.Decoder()}
            if any(layout_id(meta) == "prefix" for meta in records):
                prefix = prefix_module()
                self.decoders[prefix.Packed] = prefix.CompactCodec()
        elif self.packed:
            self.decoders = {fp32.Packed: fp32.FlowCodec()}
        if self.packed and (
            len(records) != len(blocks)
            or any(
                type(m) not in self.decoders or b.dtype.itemsize * m.words != b.size
                for m, b in zip(records, blocks, strict=True)
            )
        ):
            raise ValueError("Packed layer layout differs from model")
        self.sizes = [meta.size for meta in self.meta] if self.packed else [b.size for b in blocks]
        gc.collect()
        torch.mps.synchronize()
        torch.mps.empty_cache()
        mx.clear_cache()
        limit = LANGUAGE_LIMIT if self.language else FLOW_LIMIT
        if sections:
            limit = 84
        if not self.language and self.adaptive and self.packed:
            limit = PACKED_FLOW_LIMIT
        deadline = time.monotonic() + 1
        while True:
            free = psutil.virtual_memory().available
            # Reserve 448 MiB of driver space as during promotion. residency()
            # separately subtracts its 2.02 GiB system headroom.
            driver_space = (
                int(0.76 * torch.mps.recommended_max_memory()) - torch.mps.driver_allocated_memory()
            )
            available = min(free, driver_space - (448 << 20) + int(2.02 * GIB))
            self.keep = residency(
                self.sizes,
                available,
                limit,
                max(b.size for b in blocks) if self.packed and bank is None else 0,
            )
            if self.keep >= limit or time.monotonic() >= deadline:
                break
            time.sleep(0.05)
        if self.keep < 1:
            raise RuntimeError("Insufficient shared memory")
        self.handles = []
        self.pool = ThreadPoolExecutor(1)
        self.pending = None
        # Packed flow inputs are consumed only by the decompression kernel.
        # Hold an event for each bank until it is safe for the CPU to refill.
        self.fences = {}
        self.read_bytes = 0
        self.read_seconds = 0
        self.calls = 0
        self.stalls = 0.0
        self.counter = 0
        self.resident = {}
        self.promoted = []
        self.ring = []
        self.bank = bank

    def read(self, i, buf):
        prefix = self.cached.get(i)
        start = 0
        if prefix is not None:
            start = prefix.nbytes
            # np.copyto releases the GIL for these large disjoint byte arrays.
            dst = np.frombuffer(buf.raw, dtype=np.uint8, count=start)
            np.copyto(dst, prefix)
            self.cache_bytes += start
            if start == self.sizes[i]:
                return buf
        t = time.monotonic()
        if self.packed:
            read_layer(self.root, i, buf, self.sizes[i], start)
        else:
            self.blocks[i].read(buf.raw)
        self.read_bytes += self.sizes[i] - start
        self.read_seconds += time.monotonic() - t
        return buf

    def start(self):
        if self.packed and self.bank is None:
            # Only reader inputs need shared pages. Keep the writable decode
            # target in the same MPS allocator as the model and round-trip test.
            self.bank = torch.empty(
                max(b.size for b in self.blocks) // self.blocks[0].dtype.itemsize,
                device="mps",
                dtype=self.blocks[0].dtype,
            )
        resident, streamed = placements(len(self.blocks), self.keep)
        self.streamed = list(streamed)
        self.first = streamed[0]
        for i in resident:
            self.resident[i] = self.read(i, Shared(self.sizes[i]))
        self.bank_bytes = max(self.sizes[j] for j in streamed)
        self.ring = [Shared(self.bank_bytes) for _ in range(2)]
        self.schedule(self.first)
        self.mark(
            "stage",
            stage=self.name,
            resident=self.keep,
            available=psutil.virtual_memory().available,
            mlx=mx.get_active_memory(),
            perPass=sum(self.sizes[i] for i in streamed),
        )

    def budgets(self):
        available = psutil.virtual_memory().available
        rss = self.process.memory_info().rss
        swap = psutil.swap_memory().used - self.swap
        driver = torch.mps.driver_allocated_memory()
        recommended = torch.mps.recommended_max_memory()
        gpu_space = capacity_for_growth(available, rss, driver, recommended, swap)
        pressure = available < 2 * GIB or rss > 7.55 * GIB or swap > 0
        cpu_space = (
            0
            if pressure or driver + (448 << 20) > int(0.76 * recommended)
            else min(available - int(2.15 * GIB), int(7.55 * GIB) - rss)
        )
        return gpu_space, cpu_space, pressure

    def relieve_pressure(self, next_index):
        # Only use this for packed sections. Their parameters reference the
        # separate decode bank, never the packed pages we're about to release.
        # Insert strictly after the pending read, preserving traversal order.
        if not self.sections or not self.promoted or self.pending is None:
            return
        pending, _ = self.pending
        if pending < next_index:
            return  # Already wrapped to the next pass.
        available = psutil.virtual_memory().available
        if available >= 2 * GIB:
            return
        target = int(2.12 * GIB) - available
        dropped = []
        for layer in reversed(self.promoted.copy()):
            if layer <= pending:
                continue
            if not dropped:
                torch.mps.synchronize()
                self.headroom.clear()
                self.host_headroom.clear()
                self.promote = self.host_promote = None
            self.promoted.remove(layer)
            del self.resident[layer]
            insort(self.streamed, layer)
            target -= self.bank_bytes
            dropped.append(layer)
            if target <= 0:
                break
        if dropped:
            mx.clear_cache()
            self.mark(
                "demote",
                stage=self.name,
                layers=dropped,
                calls=self.calls,
                resident=len(self.resident),
                perPass=self.disk_bytes(),
                restoredBytes=sum(self.sizes[j] for j in dropped),
            )

    def consider_promotion(self):
        if self.calls <= 1 or self.calls >= self.passes or len(self.streamed) < 2:
            return
        budget, free, pressure = self.budgets()
        # Only the first read can be outstanding here. Never cache it, so
        # every entry is safe to evict at a pass boundary.
        if self.cached and pressure:
            self.headroom.clear()
            layer, _ = self.cached.popitem()
            self.host_headroom.clear()
            self.mark("evict", stage=self.name, layer=layer, calls=self.calls)
            return
        candidates = [j for j in self.streamed if j not in self.cached]
        if len(candidates) < 2:
            return
        self.headroom.append(budget)
        if (
            len(self.resident) < self.max_resident
            and len(self.headroom) == self.headroom.maxlen
            and min(self.headroom) >= self.bank_bytes
        ):
            self.promote = candidates[promotion_index(candidates, len(self.sizes))]
            if self.sections:
                # Maintain the three-pass reserve after subtracting the new bank.
                self.headroom = deque((n - self.bank_bytes for n in self.headroom), maxlen=3)
            else:
                self.headroom.clear()
            self.host_headroom.clear()
        elif (
            self.host_cache
            and len(self.cached) < 3
            and (budget < self.bank_bytes or len(self.resident) >= self.max_resident)
        ):
            self.host_headroom.append(free)
            if len(self.host_headroom) == self.host_headroom.maxlen:
                candidate = candidates[promotion_index(candidates, len(self.sizes))]
                self.extent = cache_extent(self.sizes[candidate], min(self.host_headroom), self.packed)
                if self.extent:
                    self.host_promote = candidate
                    self.host_headroom.clear()
        else:
            self.host_headroom.clear()

    def disk_bytes(self):
        return sum(self.sizes[j] for j in self.streamed) - sum(a.nbytes for a in self.cached.values())

    def refill(self, i, slot, fence):
        if fence is not None:
            fence.synchronize()
        return self.read(i, self.ring[slot])

    def schedule(self, i):
        slot = self.counter % 2
        fence = self.fences.pop(slot, None)
        if self.tuned:
            future = self.pool.submit(self.refill, i, slot, fence)
        else:
            if fence is not None:
                fence.synchronize()
            future = self.pool.submit(self.read, i, self.ring[slot])
        self.pending = (i, future)
        self.counter += 1

    def get(self, i):
        if i == 0:
            self.calls += 1
            self.relieve_pressure(0)
            if self.tuned and self.language and self.calls == 3:
                torch.mps.synchronize()
                torch.mps.empty_cache()
                mx.clear_cache()
                self.mark("after-prefill", stage=self.name, mlx=mx.get_active_memory())
            if self.adaptive:
                self.consider_promotion()
        elif self.sections and i % 24 == 0:
            self.relieve_pressure(i)
        slot = None
        if i in self.resident:
            source = self.resident[i]
        else:
            expected, future = self.pending
            if i != expected:
                raise RuntimeError("Layer order")
            # Fence the older ring bank before the next refill. Flushing the
            # decoder first overlapped its short GPU work with the read.
            # For the larger FP32 diffusion kernels, joining I/O first won.
            if self.language:
                torch.mps.synchronize()
            t = time.monotonic()
            source = future.result()
            self.stalls += time.monotonic() - t
            self.pending = None
            if not self.language and not self.packed:
                torch.mps.synchronize()
            slot = (self.counter - 1) % 2
            index = self.streamed.index(i)
            following = self.streamed[index + 1] if index + 1 < len(self.streamed) else None
            # Conditions can change between the pass boundary and this read.
            if i == self.promote and self.budgets()[0] < self.bank_bytes:
                self.promote = None
            if i == self.host_promote and self.budgets()[1] < self.extent:
                self.host_promote = None
            if i == self.promote:
                # The read has completed. Retain these exact pages and supply a
                # fresh bank for the next refill. No additional file read or copy.
                if self.ring[slot] is not source:
                    raise RuntimeError("Unexpected streaming buffer")
                self.resident[i] = source
                if self.sections:
                    self.promoted.append(i)
                self.ring[slot] = Shared(self.bank_bytes)
                self.streamed.pop(index)
                self.promote = None
                self.mark(
                    "promote",
                    stage=self.name,
                    layer=i,
                    calls=self.calls,
                    resident=len(self.resident),
                    perPass=self.disk_bytes(),
                )
            elif i == self.host_promote:
                # Keep a CPU-only copy. The read thread still fills the same
                # fenced pair of Metal buffers on subsequent traversals.
                self.cached[i] = np.frombuffer(source.raw, dtype=np.uint8, count=self.extent).copy()
                self.host_promote = None
                self.cache_peak = max(self.cache_peak, len(self.cached))
                self.mark(
                    "cache",
                    stage=self.name,
                    layer=i,
                    calls=self.calls,
                    cached=len(self.cached),
                    savedBytes=self.extent,
                    perPass=self.disk_bytes(),
                )
            if following is not None:
                self.schedule(following)
            elif self.calls < self.passes:
                self.schedule(self.first)
        if self.packed:
            result = self.decoders[type(self.meta[i])].decode(source.device, self.bank, self.meta[i])
            if not self.language and slot is not None and i not in self.resident:
                # Compute on the decoded output can continue after this event.
                fence = torch.mps.Event()
                fence.record()
                self.fences[slot] = fence
            return result
        return source.device[: self.blocks[i].size].view(self.blocks[i].dtype)

    def close(self):
        self.pool.shutdown(wait=True)
        torch.mps.synchronize()
        self.pending = None
        for h in self.handles:
            h.remove()
        self.handles.clear()
        for b in self.blocks:
            for param, _, w in b.bindings:
                param.data = torch.empty(0, device="mps", dtype=w.dtype)
        final_count = len(self.resident)
        self.fences.clear()
        self.resident.clear()
        self.cached.clear()
        self.ring.clear()
        self.bank = None
        gc.collect()
        torch.mps.synchronize()
        torch.mps.empty_cache()
        mx.clear_cache()
        self.mark(
            "retire",
            stage=self.name,
            calls=self.calls,
            resident=final_count,
            read=round(self.read_seconds, 3),
            stalls=round(self.stalls, 3),
            stagedBytes=self.read_bytes,
            cacheBytes=self.cache_bytes,
            peakCached=self.cache_peak,
            mlx=mx.get_active_memory(),
        )

    def install(self):
        def handler(i, b):
            def enter(module, args):
                b.bind(self.get(i))

            return enter

        self.start()
        for i, b in enumerate(self.blocks):
            self.handles.append(b.module.register_forward_pre_hook(handler(i, b)))
        return self

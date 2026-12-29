"""Optional BF16 lossless packing trial for the MiniMax Metal benchmark.

Each group of 256 weights has a 32-bit cursor into the exception stream.
The low bytes are literal. Three bit planes select seven frequent high
bytes or an exception. One SIMD group decodes 256 words independently.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

if __package__:
    from .minimax_metal_pack import CHUNK_WORDS, PAGE, max_size
else:
    from minimax_metal_pack import CHUNK_WORDS, PAGE, max_size

GROUP = 256


def _layout(n):
    groups = (n + GROUP - 1) // GROUP
    low = 8 + 4 * groups
    planes = low + GROUP * groups
    return groups, low, planes, planes + 96 * groups


def _padded(size):
    return (size + PAGE - 1) // PAGE * PAGE


@dataclass(frozen=True)
class Packed:
    words: int
    escapes: int
    size: int
    raw: bool = False

    def __post_init__(self):
        capacity = max_size(self.words * 2)
        if self.raw:
            if self.size != capacity or self.escapes:
                raise ValueError("Invalid raw slab")
        elif not (
            0 <= self.escapes <= self.words
            and self.size == _padded(_layout(self.words)[3] + self.escapes)
            and self.size < capacity
        ):
            raise ValueError("Invalid packed slab")


def encode(src, dst):
    """Write a self-contained slab into the supplied, non-overlapping bank."""
    data = np.frombuffer(src, dtype=np.uint8)
    capacity = max_size(data.size)
    out = np.frombuffer(dst, dtype=np.uint8, count=capacity)
    if not out.flags.writeable or np.shares_memory(data, out):
        raise ValueError("Use a writable, disjoint output bank")
    high = data[1::2]
    n = high.size
    counts = np.zeros(256, dtype=np.int64)
    for start in range(0, n, CHUNK_WORDS):
        counts += np.bincount(high[start : start + CHUNK_WORDS], minlength=256)
    common = np.argsort(counts)[-7:]
    escapes = n - int(counts[common].sum())
    groups, low, planes, tail = _layout(n)
    size = _padded(tail + escapes)
    if size >= capacity:
        out[: data.size] = data
        out[data.size :] = 0
        return Packed(n, 0, capacity, raw=True)

    table = np.full(256, 7, dtype=np.uint8)
    table[common] = np.arange(7, dtype=np.uint8)
    out[:7] = common
    out[7] = 0
    out[low : low + n] = data[::2]
    out[low + n : planes] = 0
    out[tail + escapes : size] = 0
    offsets = out[8:low].view("<u4")
    bits = out[planes:tail].reshape(3, groups * 32)
    cursor = 0
    for start in range(0, n, CHUNK_WORDS):
        chunk = high[start : start + CHUNK_WORDS]
        indices = table[chunk]
        if chunk.size % GROUP:
            indices = np.pad(indices, (0, GROUP - chunk.size % GROUP))
        missing = indices == 7
        group_counts = np.count_nonzero(missing.reshape(-1, GROUP), axis=1)
        group_end = np.cumsum(group_counts, dtype=np.uint32) + cursor
        first = start // GROUP
        offsets[first] = cursor
        offsets[first + 1 : first + group_counts.size] = group_end[:-1]
        stop = int(group_end[-1])
        out[tail + cursor : tail + stop] = chunk[missing[: chunk.size]]
        cursor = stop
        for bit in range(3):
            codes = np.packbits(indices & (1 << bit), bitorder="little")
            bits[bit, start // 8 : start // 8 + codes.size] = codes
    if cursor != escapes:
        raise RuntimeError("Source changed during packing")
    return Packed(n, escapes, size)


_SOURCE = """
#include <metal_stdlib>
using namespace metal;
kernel void decode_octets(device const uchar* src, device const uint* offsets,
                          device ushort* output, constant uint& n, constant uint& count,
                          uint i [[thread_position_in_grid]]) {
    const uint groups = (n + 255) / 256;
    const uint low = 8 + groups * 4;
    const uint stride = groups * 32;
    const uint planes = low + groups * 256;
    const uint tail = planes + 3 * stride;
    const uint a = src[planes + i];
    const uint b = src[planes + stride + i];
    const uint c = src[planes + 2 * stride + i];
    const uint mask = a & b & c;
    uint cursor = offsets[i / 32] + simd_prefix_exclusive_sum(popcount(mask));
    for (uint j = 0; j < 8; ++j) {
        const uint word = i * 8 + j;
        if (word >= n) break;
        const uint k = ((a >> j) & 1) | (((b >> j) & 1) << 1) | (((c >> j) & 1) << 2);
        const ushort hi = k == 7 && cursor < count ? src[tail + cursor] : src[k];
        cursor += uint(k == 7);
        output[word] = (hi << 8) | src[low + word];
    }
}
"""


class Decoder:
    def __init__(self):
        import torch

        self.lib = torch.mps.compile_shader(_SOURCE)
        if self.lib.decode_octets.thread_execution_width != 32:
            raise RuntimeError("Expected a 32-lane Apple GPU")

    def decode(self, src, dst, meta: Packed):
        """Enqueue a read of src. Synchronize before refilling the input bank."""
        import torch

        if (
            src.dtype != torch.uint8
            or dst.dtype != torch.bfloat16
            or src.device.type != "mps"
            or dst.device != src.device
            or src.numel() < meta.size
            or dst.numel() < meta.words
            or src.untyped_storage().data_ptr() == dst.untyped_storage().data_ptr()
            or any(t.ndim != 1 or not t.is_contiguous() or t.storage_offset() for t in (src, dst))
        ):
            raise ValueError("Expected disjoint flat MPS byte and BF16 banks of adequate size")
        output = dst[: meta.words]
        if meta.raw:
            output.view(torch.uint8).copy_(src[: 2 * meta.words], non_blocking=True)
            return output
        groups, low, _, _ = _layout(meta.words)
        self.lib.decode_octets(
            src,
            src[8:low],
            output,
            meta.words,
            meta.escapes,
            threads=groups * 32,
            group_size=32,
            arg_casts="int32",
        )
        return output

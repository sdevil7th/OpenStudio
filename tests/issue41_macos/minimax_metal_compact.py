"""Lossless BF16 compression trial for the isolated MiniMax benchmark.

Each 512-word block keeps the low bytes, signs and a nonzero-rank mask.
Ranks refer to the six most frequent unsigned high bytes. The variable
payload contains a mask for rank > 1 among rank > 0, another for rank > 2
among rank > 1, two-bit indices for ranks 3, 4, 5 or escape, and seven
literal bits per escape. One SIMD group reconstructs an entire block.
"""

from dataclasses import dataclass

import numpy as np

if __package__:
    from .minimax_metal_pack import _align, max_size
else:
    from minimax_metal_pack import _align, max_size

BLOCK = 512


def _layout(n):
    # Offsets in bytes. One zero guard word permits unaligned two-word loads.
    masks = n + 8
    offsets = masks + n // 4
    payload = offsets + 4 * (n // BLOCK)
    return masks, offsets, payload


def _size(n, bits):
    return _align(_layout(n)[2] + 4 * ((bits + 31) // 32 + 1))


@dataclass(frozen=True)
class Packed:
    words: int
    escapes: int
    size: int
    raw: bool = False
    bits: int = 0

    def __post_init__(self):
        capacity = max_size(2 * self.words)
        if capacity != 2 * self.words:
            raise ValueError("Expected a page-aligned BF16 layer")
        if self.raw:
            if self.escapes or self.bits or self.size != capacity:
                raise ValueError("Invalid raw layer")
        elif not (
            0 <= self.escapes <= self.words
            and 11 * self.escapes <= self.bits <= 4 * self.words + 7 * self.escapes
            and self.size == _size(self.words, self.bits)
            and self.size < capacity
        ):
            raise ValueError("Invalid compact layer")


def _plan(counts):
    counts = np.asarray(counts)
    if counts.shape != (256,) or counts.dtype.kind not in "iu" or counts.min() < 0:
        raise ValueError("Expected a complete 256-bin high-byte histogram")
    if counts.max() > 1 << 28:
        raise ValueError("Oversized layer")
    n = int(counts.sum())
    if max_size(2 * n) != 2 * n:
        raise ValueError("Expected a page-aligned BF16 layer")
    bins = counts.astype(np.int64).reshape(2, 128).sum(axis=0)
    common = np.argsort(-bins, kind="stable")[:6]
    escapes = n - int(bins[common].sum())
    bits = int(bins[common] @ [0, 1, 2, 4, 4, 4]) + 11 * escapes
    size = _size(n, bits)
    if size >= 2 * n:
        return Packed(n, 0, 2 * n, raw=True), None
    table = np.full(136, 6, dtype=np.uint8)
    table[common] = np.arange(6, dtype=np.uint8)
    table[128:134] = common
    table[134:] = 0
    return Packed(n, escapes, size, bits=bits), table


def expected_size(counts):
    """Return the exact page-rounded byte count including the raw fallback."""
    return _plan(counts)[0].size


_SOURCE = """
#include <metal_stdlib>
using namespace metal;

kernel void measure_block(device const ushort* src, device uchar* low,
                          device const uchar* table, device uint* masks,
                          device uint* sizes, constant uint& n,
                          uint i [[thread_position_in_grid]]) {
    if (i < 8) low[n + i] = table[128 + i];
    if (i == 0) sizes[0] = 0;
    uint sign = 0, a = 0, bits = 0;
    for (uint j = 0; j < 16; ++j) {
        const uint word = i * 16 + j;
        const uint value = src[word];
        const uint rank = table[(value >> 8) & 127];
        low[word] = uchar(value);
        sign |= (value >> 15) << j;
        a |= uint(rank > 0) << j;
        bits += uint(rank > 0) + uint(rank > 1) + 2 * uint(rank > 2) + 7 * uint(rank == 6);
    }
    masks[i] = (sign << 16) | a;
    const uint total = simd_sum(bits);
    if ((i & 31) == 0) sizes[1 + i / 32] = total;
}

// Adjacent lanes can share a boundary word. Their bits never overlap.
inline void put_bits(device atomic_uint* dst, uint pos, uint len, uint value) {
    if (!len || !value) return;
    const uint shift = pos & 31;
    atomic_fetch_or_explicit(dst + (pos >> 5), value << shift, memory_order_relaxed);
    if (shift + len > 32)
        atomic_fetch_or_explicit(dst + (pos >> 5) + 1, value >> (32 - shift), memory_order_relaxed);
}

kernel void write_block(device const ushort* src, device const uchar* table,
                        device const uint* starts, device uint* offsets,
                        device atomic_uint* payload, uint i [[thread_position_in_grid]]) {
    uint b = 0, c = 0, d = 0, nb = 0, nc = 0, nd = 0, escape = 0;
    for (uint j = 0; j < 16; ++j) {
        const uint rank = table[(src[i * 16 + j] >> 8) & 127];
        b |= uint(rank > 1) << nb;
        c |= uint(rank > 2) << nc;
        d |= (rank > 2 ? rank - 3 : 0u) << nd;
        escape |= uint(rank == 6) << j;
        nb += uint(rank > 0);
        nc += uint(rank > 1);
        nd += 2 * uint(rank > 2);
    }
    uint start = starts[i / 32];
    if ((i & 31) == 0) offsets[i / 32] = start;
    put_bits(payload, start + simd_prefix_exclusive_sum(nb), nb, b);
    start += simd_sum(nb);
    put_bits(payload, start + simd_prefix_exclusive_sum(nc), nc, c);
    start += simd_sum(nc);
    put_bits(payload, start + simd_prefix_exclusive_sum(nd), nd, d);
    start += simd_sum(nd) + 7 * simd_prefix_exclusive_sum(popcount(escape));
    while (escape) {
        const uint j = ctz(escape);
        put_bits(payload, start, 7, (src[i * 16 + j] >> 8) & 127);
        start += 7;
        escape &= escape - 1;
    }
}

inline uint get_bits(device const uint* src, uint pos, uint len, uint limit) {
    if (!len || pos > limit || len > limit - pos) return 0;
    uint index = pos >> 5, shift = pos & 31;
    uint value = src[index] >> shift;
    if (shift + len > 32) value |= src[index + 1] << (32 - shift);
    return value & (0xffffffffu >> (32 - len));
}

kernel void read_block(device const uchar4* low, device const uchar* table,
                       device const uint* masks, device const uint* offsets,
                       device const uint* payload, device ushort4* output,
                       constant uint& limit, uint i [[thread_position_in_grid]]) {
    const uint signs = masks[i] >> 16;
    const uint a = masks[i] & 65535;
    uint start = offsets[i / 32];
    const uint nb = popcount(a);
    const uint b = get_bits(payload, start + simd_prefix_exclusive_sum(nb), nb, limit);
    start += simd_sum(nb);
    const uint nc = popcount(b);
    const uint c = get_bits(payload, start + simd_prefix_exclusive_sum(nc), nc, limit);
    start += simd_sum(nc);
    const uint nd = 2 * popcount(c);
    const uint d = get_bits(payload, start + simd_prefix_exclusive_sum(nd), nd, limit);
    const uint escapes = d & (d >> 1) & 0x55555555u;
    start += simd_sum(nd) + 7 * simd_prefix_exclusive_sum(popcount(escapes));
    for (uint part = 0; part < 4; ++part) {
        const uint v = 4 * i + part;
        ushort4 words = ushort4(low[v]);
        for (uint j = 0; j < 4; ++j) {
            const uint bit = 4 * part + j;
            const uint ib = popcount(a & ((1u << bit) - 1));
            const uint ic = popcount(b & ((1u << ib) - 1));
            const uint id = 2 * popcount(c & ((1u << ic) - 1));
            const uint rank = !(a & (1u << bit)) ? 0 :
                              !(b & (1u << ib)) ? 1 :
                              !(c & (1u << ic)) ? 2 : 3 + ((d >> id) & 3);
            uint mag = table[rank];
            if (rank == 6) {
                const uint idx = popcount(escapes & ((1u << id) - 1));
                mag = get_bits(payload, start + 7 * idx, 7, limit);
            }
            words[j] |= ushort((mag << 8) | (((signs >> bit) & 1) << 15));
        }
        output[v] = words;
    }
}
"""


def _check(src, dst, dtype):
    import torch

    if (
        src.dtype != torch.uint8
        or dst.dtype != dtype
        or src.device.type != "mps"
        or dst.device != src.device
        or src.untyped_storage().data_ptr() == dst.untyped_storage().data_ptr()
        or any(t.ndim != 1 or not t.is_contiguous() or t.storage_offset() for t in (src, dst))
    ):
        raise ValueError("Expected disjoint, contiguous flat MPS banks")


class CompactCodec:
    def __init__(self):
        import torch

        self.lib = torch.mps.compile_shader(_SOURCE)
        for kernel in (self.lib.measure_block, self.lib.write_block, self.lib.read_block):
            if kernel.thread_execution_width != 32:
                raise RuntimeError("Expected a 32-lane Apple GPU")

    def encode(self, src, dst, counts):
        """Pack flat MPS byte banks. The caller may write the output to disk immediately."""
        import torch

        _check(src, dst, torch.uint8)
        meta, table = _plan(counts)
        n = meta.words
        if src.numel() != 2 * n or dst.numel() < meta.size:
            raise ValueError("Inconsistent source or insufficient destination")
        if meta.raw:
            dst[: meta.size].copy_(src, non_blocking=True)
        else:
            table = torch.from_numpy(table).to(src.device)
            masks, offsets, payload = _layout(n)
            sizes = torch.empty(n // BLOCK + 1, device=src.device, dtype=torch.int32)
            launch = dict(threads=n // 16, group_size=128, arg_casts="int32")
            self.lib.measure_block(src, dst, table, dst[masks:offsets], sizes, n, **launch)
            starts = torch.cumsum(sizes, dim=0, dtype=torch.int32)
            if int(starts[-1].item()) != meta.bits:
                raise ValueError("Histogram does not describe this layer")
            data = dst[payload : meta.size]
            data.zero_()
            # Atomic OR requires a fully cleared payload. On the MLX-backed
            # bank the clear raced the first writes on M6, even on fresh pages.
            torch.mps.synchronize()
            self.lib.write_block(src, table, starts, dst[offsets:payload], data, **launch)
        torch.mps.synchronize()
        return meta

    def decode(self, src, dst, meta: Packed):
        """Enqueue a decode. Synchronize MPS before refilling the input bank."""
        import torch

        _check(src, dst, torch.bfloat16)
        if not isinstance(meta, Packed) or src.numel() < meta.size or dst.numel() < meta.words:
            raise ValueError("Invalid metadata or insufficient capacity")
        n = meta.words
        output = dst[:n]
        if meta.raw:
            output.view(torch.uint8).copy_(src[: meta.size], non_blocking=True)
        else:
            masks, offsets, payload = _layout(n)
            self.lib.read_block(
                src,
                src[n:masks],
                src[masks:offsets],
                src[offsets:payload],
                src[payload : meta.size],
                output,
                meta.bits,
                threads=n // 16,
                group_size=128,
                arg_casts="int32",
            )
        return output

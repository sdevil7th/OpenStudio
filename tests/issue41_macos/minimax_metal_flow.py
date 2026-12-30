"""Lossless, page-aligned FP32 flow weights for the isolated MiniMax benchmark.

The first 2*n bytes are the literal low halves. The rest is the pack11
layout for the high halves, padded once at the end of the whole slab.
All kernels operate on integer bit patterns, including signed zeros and NaNs.
"""

from dataclasses import dataclass

if __package__:
    from . import minimax_metal_pack11 as pack11
    from .minimax_metal_encode import _dictionary
else:
    import minimax_metal_pack11 as pack11
    from minimax_metal_encode import _dictionary


@dataclass(frozen=True)
class Packed:
    words: int
    escapes: int
    size: int
    raw: bool = False

    def __post_init__(self):
        capacity = pack11.max_size(4 * self.words)
        if capacity != 4 * self.words:
            raise ValueError("Expected a page-aligned FP32 source")
        if self.raw:
            if self.size != capacity or self.escapes:
                raise ValueError("Invalid raw flow slab")
        elif not (
            0 <= self.escapes <= self.words
            and self.size
            == pack11._padded(2 * self.words + pack11._layout(self.words)[3] + self.escapes)
            and self.size < capacity
        ):
            raise ValueError("Invalid packed flow slab")


_SOURCE = """
#include <metal_stdlib>
using namespace metal;

// One lane handles eight consecutive FP32 words. Full 16 KiB pages ensure
// that every group of 32 lanes covers exactly 256 words, with no short tail.
kernel void encode_flow(device const uint4* src, device ushort4* low,
                        device uchar* header, device uchar4* middle,
                        device const uchar* table, device uint* counts,
                        constant uint& n, uint i [[thread_position_in_grid]]) {
    if (i < 8) header[i] = table[256 + i];
    if (i == 0) counts[0] = 0;
    const uint planes = 8 + n / 64 + n;
    const uint stride = n / 8;
    uint a = 0, b = 0, c = 0;
    for (uint part = 0; part < 2; ++part) {
        const uint v = 2 * i + part;
        const uint4 bits = src[v];
        low[v] = ushort4(bits);
        middle[v] = uchar4(bits >> 16);
        for (uint j = 0; j < 4; ++j) {
            const uint k = table[bits[j] >> 24];
            const uint shift = part * 4 + j;
            a |= (k & 1) << shift;
            b |= ((k >> 1) & 1) << shift;
            c |= ((k >> 2) & 1) << shift;
        }
    }
    header[planes + i] = uchar(a);
    header[planes + stride + i] = uchar(b);
    header[planes + 2 * stride + i] = uchar(c);
    const uint count = simd_sum(popcount(a & b & c));
    if ((i & 31) == 0) counts[1 + i / 32] = count;
}

// Read exception masks from the finished planes, avoiding another scratch bank.
kernel void scatter_flow(device const uint* src, device const uchar* planes,
                         device const uint* offsets, device uint* positions,
                         device uchar* values, constant uint& stride,
                         uint i [[thread_position_in_grid]]) {
    const uint mask = planes[i] & planes[stride + i] & planes[2 * stride + i];
    const uint offset = offsets[i / 32];
    uint cursor = offset + simd_prefix_exclusive_sum(popcount(mask));
    if ((i & 31) == 0) positions[i / 32] = offset;
    if (!mask) return;
    for (uint j = 0; j < 8; ++j)
        if ((mask & (1u << j)) != 0)
            values[cursor++] = uchar(src[i * 8 + j] >> 24);
}

kernel void decode_flow(device const ushort4* low, device const uchar* header,
                        device const uchar4* middle, device const uint* positions,
                        device uint4* dst, constant uint& n, constant uint& count,
                        uint i [[thread_position_in_grid]]) {
    const uint planes = 8 + n / 64 + n;
    const uint stride = n / 8;
    const uint tail = planes + 3 * stride;
    const uint a = header[planes + i];
    const uint b = header[planes + stride + i];
    const uint c = header[planes + 2 * stride + i];
    uint cursor = positions[i / 32] + simd_prefix_exclusive_sum(popcount(a & b & c));
    for (uint part = 0; part < 2; ++part) {
        const uint v = 2 * i + part;
        uint4 bits = uint4(low[v]) | (uint4(middle[v]) << 16);
        for (uint j = 0; j < 4; ++j) {
            const uint shift = part * 4 + j;
            const uint k = ((a >> shift) & 1) | (((b >> shift) & 1) << 1) | (((c >> shift) & 1) << 2);
            const uint high = k == 7 && cursor < count ? header[tail + cursor] : header[k];
            cursor += uint(k == 7);
            bits[j] |= high << 24;
        }
        dst[v] = bits;
    }
}
"""


def _check_banks(src, dst, output_dtype):
    import torch

    if (
        src.dtype != torch.uint8
        or dst.dtype != output_dtype
        or src.device.type != "mps"
        or dst.device != src.device
        or src.untyped_storage().data_ptr() == dst.untyped_storage().data_ptr()
        or any(t.ndim != 1 or not t.is_contiguous() or t.storage_offset() for t in (src, dst))
    ):
        raise ValueError("Expected separate, flat, contiguous MPS banks")


class FlowCodec:
    def __init__(self):
        import torch

        self.lib = torch.mps.compile_shader(_SOURCE)
        for kernel in (self.lib.encode_flow, self.lib.scatter_flow, self.lib.decode_flow):
            if kernel.thread_execution_width != 32:
                raise RuntimeError("Expected a 32-lane Apple GPU")

    def encode(self, src, dst, common):
        """Pack a complete FP32 byte bank and synchronize before the caller writes it to disk."""
        import torch

        _check_banks(src, dst, torch.uint8)
        capacity = pack11.max_size(src.numel())
        if src.numel() != capacity or dst.numel() < capacity or len(common) != 7:
            raise ValueError(
                "Expected complete pages, output capacity for raw data and seven high bytes"
            )
        table = torch.from_numpy(_dictionary(common)).to(src.device)
        n = capacity // 4
        groups, middle, planes, tail = pack11._layout(n)
        counts = torch.empty(groups + 1, device=src.device, dtype=torch.int32)
        header = dst[2 * n : capacity]
        launch = dict(threads=n // 8, group_size=128, arg_casts="int32")
        self.lib.encode_flow(src, dst, header, header[middle:planes], table, counts, n, **launch)
        offsets = torch.cumsum(counts, dim=0, dtype=torch.int32)
        escapes = int(offsets[-1].item())
        if not 0 <= escapes <= n:
            raise RuntimeError("Invalid flow exception count")
        used = 2 * n + tail + escapes
        size = pack11._padded(used)
        if size >= capacity:
            dst[:capacity].copy_(src, non_blocking=True)
            meta = Packed(n, 0, capacity, raw=True)
        else:
            meta = Packed(n, escapes, size)
            positions = header[8:middle]
            if escapes:
                self.lib.scatter_flow(
                    src,
                    header[planes:tail],
                    offsets,
                    positions,
                    header[tail : tail + escapes],
                    n // 8,
                    **launch,
                )
            else:
                positions.zero_()
            if used < size:
                dst[used:size].zero_()
        torch.mps.synchronize()
        return meta

    def decode(self, src, dst, meta: Packed):
        """Return a view of the reconstructed bank. Fence MPS before refilling src."""
        import torch

        _check_banks(src, dst, torch.float32)
        if not isinstance(meta, Packed) or src.numel() < meta.size or dst.numel() < meta.words:
            raise ValueError("Expected valid flow metadata and adequate input and output capacity")
        n = meta.words
        output = dst[:n]
        if meta.raw:
            output.view(torch.uint8).copy_(src[: 4 * n], non_blocking=True)
            return output
        _, middle, planes, _ = pack11._layout(n)
        header = src[2 * n : meta.size]
        self.lib.decode_flow(
            src,
            header,
            header[middle:planes],
            header[8:middle],
            output,
            n,
            meta.escapes,
            threads=n // 8,
            group_size=128,
            arg_casts="int32",
        )
        return output

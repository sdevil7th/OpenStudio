"""GPU encoder for page-aligned BF16 slabs in the local MiniMax benchmark.

The caller supplies the high-byte dictionary in code order. Both layouts are
identical to the CPU encoders, including exception ordering and page padding.
"""

import numpy as np

if __package__:
    from . import minimax_metal_pack as pack12
    from . import minimax_metal_pack11 as pack11
else:
    import minimax_metal_pack as pack12
    import minimax_metal_pack11 as pack11


_SOURCE = """
#include <metal_stdlib>
using namespace metal;

// One lane owns eight words. Each SIMD group counts its 256-word block.
kernel void pack_codes(device const ushort* src, device uchar* dst,
                       device const uchar* table, device uint* counts,
                       device uchar* masks, constant uint& n, constant uint& entries,
                       uint i [[thread_position_in_grid]]) {
    const bool planes = entries == 7;
    const uint low = planes ? 8 + n / 64 : 16;
    const uint codes = low + n;
    const uint stride = n / 8;
    if (i < (planes ? 8u : 16u)) dst[i] = table[256 + i];
    if (i == 0) counts[0] = 0;
    uint a = 0, b = 0, c = 0, pairs = 0, mask = 0;
    for (uint j = 0; j < 8; ++j) {
        const uint word = i * 8 + j;
        const ushort bits = src[word];
        const uint k = table[bits >> 8];
        dst[low + word] = uchar(bits);
        mask |= uint(k == entries) << j;
        if (planes) {
            a |= (k & 1) << j;
            b |= ((k >> 1) & 1) << j;
            c |= ((k >> 2) & 1) << j;
        } else {
            pairs |= (k & 15) << (4 * j);
        }
    }
    if (planes) {
        dst[codes + i] = uchar(a);
        dst[codes + stride + i] = uchar(b);
        dst[codes + 2 * stride + i] = uchar(c);
    } else {
        for (uint j = 0; j < 4; ++j) dst[codes + 4 * i + j] = uchar(pairs >> (8 * j));
    }
    masks[i] = uchar(mask);
    const uint total = simd_sum(popcount(mask));
    if ((i & 31) == 0) counts[1 + i / 32] = total;
}

// The group scan and lane scan assign increasing, disjoint destinations.
// Skip the second source fetch entirely for octets without exceptions.
kernel void scatter_exceptions(device const ushort* src, device const uchar* masks,
                               device const uint* offsets, device uint* positions,
                               device uchar* values, constant uint& entries,
                               uint i [[thread_position_in_grid]]) {
    const uint mask = masks[i];
    const uint offset = offsets[i / 32];
    uint cursor = offset + simd_prefix_exclusive_sum(popcount(mask));
    if (entries == 7 && (i & 31) == 0) positions[i / 32] = offset;
    if (mask == 0) return;
    for (uint j = 0; j < 8; ++j) {
        if ((mask & (1u << j)) == 0) continue;
        const uint word = i * 8 + j;
        const ushort bits = src[word];
        if (entries == 7) {
            values[cursor] = uchar(bits >> 8);
        } else {
            positions[cursor] = word;
            values[2 * cursor] = uchar(bits);
            values[2 * cursor + 1] = uchar(bits >> 8);
        }
        ++cursor;
    }
}
"""


def _dictionary(common):
    codes = np.asarray(common)
    if (
        codes.shape not in ((7,), (16,))
        or codes.dtype.kind not in "iu"
        or codes.min() < 0
        or codes.max() > 255
        or np.unique(codes).size != codes.size
    ):
        raise ValueError("Expected seven or sixteen distinct high bytes")
    table = np.full(272, codes.size, dtype=np.uint8)
    table[codes] = np.arange(codes.size, dtype=np.uint8)
    table[256:] = 0
    table[256 : 256 + codes.size] = codes
    return table


class Encoder:
    """Construct once per benchmark. The output is safe for disk I/O on return."""

    def __init__(self):
        import torch

        self.lib = torch.mps.compile_shader(_SOURCE)
        for kernel in (self.lib.pack_codes, self.lib.scatter_exceptions):
            if kernel.thread_execution_width != 32:
                raise RuntimeError("Expected a 32-lane Apple GPU")

    def encode(self, src, dst, common):
        """Encode one complete layer using seven (pack11) or sixteen (pack12) dictionary entries."""
        import torch

        capacity = pack12.max_size(src.numel())
        if (
            capacity != src.numel()
            or dst.numel() < capacity
            or src.device.type != "mps"
            or dst.device != src.device
            or src.untyped_storage().data_ptr() == dst.untyped_storage().data_ptr()
            or any(
                t.dtype != torch.uint8 or t.ndim != 1 or not t.is_contiguous() or t.storage_offset()
                for t in (src, dst)
            )
        ):
            raise ValueError("Expected disjoint flat MPS byte banks and a page-aligned source size")
        table = torch.from_numpy(_dictionary(common)).to(src.device)
        entries = len(common)
        n = capacity // 2
        threads = n // 8
        masks = torch.empty(threads, device=src.device, dtype=torch.uint8)
        counts = torch.empty(1 + n // 256, device=src.device, dtype=torch.int32)
        self.lib.pack_codes(
            src,
            dst,
            table,
            counts,
            masks,
            n,
            entries,
            threads=threads,
            group_size=128,
            arg_casts="int32",
        )
        offsets = torch.cumsum(counts, dim=0, dtype=torch.int32)
        escapes = int(offsets[-1].item())
        if not 0 <= escapes <= n:
            raise RuntimeError("Invalid Metal exception count")
        if entries == 7:
            codec = pack11
            _, low, _, tail = pack11._layout(n)
            positions = dst[8:low]
            values = tail
            used = tail + escapes
        else:
            codec = pack12
            tail = pack12._patch_start(n)
            values = tail + 4 * escapes
            positions = dst[tail:values]
            used = values + 2 * escapes
        size = pack12._align(used)
        if size >= capacity:
            dst[:capacity].copy_(src, non_blocking=True)
            meta = codec.Packed(n, 0, capacity, raw=True)
        else:
            meta = codec.Packed(n, escapes, size)
            if escapes:
                self.lib.scatter_exceptions(
                    src,
                    masks,
                    offsets,
                    positions,
                    dst[values:used],
                    entries,
                    threads=threads,
                    group_size=128,
                    arg_casts="int32",
                )
            elif entries == 7:
                positions.zero_()
            if size > used:
                dst[used:size].zero_()
        torch.mps.synchronize()
        return meta

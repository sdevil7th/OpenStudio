"""Lossless BF16 slab codec for the isolated MiniMax Metal benchmark.

Each pair stores two original low bytes and one byte of high-byte indices.
An explicit exception list restores uncommon bit patterns, including signed
zero, infinities and NaN payloads. No floating-point operation touches a word.
The caller owns all buffers and retains the metadata for each encoded slab.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

PAGE = 16384
CHUNK_WORDS = 2 << 20
TABLE = 16
MAX_BYTES = 512 << 20


def _align(size, alignment=PAGE):
    return (size + alignment - 1) // alignment * alignment


def max_size(nbytes):
    """The incompressible case uses the original words with page padding."""
    if not 0 < nbytes <= MAX_BYTES or nbytes % 2:
        raise ValueError("Expected at most 512 MiB of complete BF16 words")
    return _align(nbytes)


def _patch_start(words):
    return _align(TABLE + words + (words + 1) // 2, 4)


@dataclass(frozen=True)
class Packed:
    words: int
    escapes: int
    size: int
    raw: bool = False

    def __post_init__(self):
        limit = max_size(2 * self.words)
        if self.raw:
            if self.escapes or self.size != limit:
                raise ValueError("Invalid raw slab")
        elif not (
            0 <= self.escapes <= self.words
            and self.size == _align(_patch_start(self.words) + 6 * self.escapes)
            and self.size < limit
        ):
            raise ValueError("Invalid packed slab")


def encode(src, dst):
    """Encode a little-endian BF16 byte buffer into a separate writable buffer."""
    data = np.frombuffer(src, dtype=np.uint8)
    capacity = max_size(data.size)
    out = np.frombuffer(dst, dtype=np.uint8, count=capacity)
    if not out.flags.writeable or np.shares_memory(data, out):
        raise ValueError("Use a writable, disjoint output bank")
    n = data.size // 2
    high = data[1::2]
    counts = np.zeros(256, dtype=np.int64)
    for start in range(0, n, CHUNK_WORDS):
        counts += np.bincount(high[start : start + CHUNK_WORDS], minlength=256)

    # Explicit indices mean all 16 entries can be used, even when some
    # escaped words temporarily receive the code for table entry zero.
    common = np.argsort(counts)[-TABLE:]
    escapes = n - int(counts[common].sum())
    patch = _patch_start(n)
    used = patch + 6 * escapes
    if _align(used) >= capacity:
        out[: data.size] = data
        out[data.size :] = 0
        return Packed(n, 0, capacity, raw=True)

    meta = Packed(n, escapes, _align(used))
    out[:TABLE] = common
    out[TABLE : TABLE + n] = data[::2]
    codes = out[TABLE + n : patch]
    codes[-4:] = 0
    out[used : meta.size] = 0
    indices = out[patch : patch + 4 * escapes].view("<u4")
    values = out[patch + 4 * escapes : used].view("<u2")
    words = data.view("<u2")
    lookup = np.full(256, TABLE, dtype=np.uint8)
    lookup[common] = np.arange(TABLE, dtype=np.uint8)
    cursor = 0
    for start in range(0, n, CHUNK_WORDS):
        selection = lookup[high[start : start + CHUNK_WORDS]]
        missing = np.flatnonzero(selection == TABLE)
        if missing.size:
            selection[missing] = 0
            positions = start + missing
            end = cursor + missing.size
            indices[cursor:end] = positions
            values[cursor:end] = words[positions]
            cursor = end
        pairs = selection.size // 2
        offset = start // 2
        codes[offset : offset + pairs] = selection[: 2 * pairs : 2] | (selection[1::2] << 4)
        if selection.size % 2:
            codes[offset + pairs] = selection[-1]
    if cursor != escapes:
        raise RuntimeError("Source changed during packing")
    return meta


_SOURCE = """
kernel void decode_pairs(device const uchar* src, device ushort* dst,
                         constant uint& n, uint i [[thread_position_in_grid]]) {
    const uint j = i * 2;
    const uchar code = src[16 + n + i];
    dst[j] = ushort(src[16 + j]) | (ushort(src[code & 15]) << 8);
    if (j + 1 < n)
        dst[j + 1] = ushort(src[17 + j]) | (ushort(src[code >> 4]) << 8);
}

kernel void restore_words(device const uint* indices, device const ushort* values,
                          device ushort* dst, constant uint& n,
                          uint i [[thread_position_in_grid]]) {
    const uint index = indices[i];
    if (index < n)
        dst[index] = values[i];
}
"""


class Decoder:
    """Enqueue reconstruction on the same MPS stream as the model kernels."""

    def __init__(self):
        import torch

        self.lib = torch.mps.compile_shader(_SOURCE)

    def decode(self, src, dst, meta: Packed):
        """Caller must wait for GPU completion before refilling shared storage."""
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
        self.lib.decode_pairs(src, output, meta.words, threads=(meta.words + 1) // 2, arg_casts="int32")
        if meta.escapes:
            patch = _patch_start(meta.words)
            values = patch + 4 * meta.escapes
            self.lib.restore_words(
                src[patch:values],
                src[values : values + 2 * meta.escapes],
                output,
                meta.words,
                threads=meta.escapes,
                arg_casts="int32",
            )
        return output

"""Independent byte-level reference for the compact BF16 storage trial."""

import mmap
import os
import sys
import unittest

import numpy as np

if __package__:
    from . import minimax_metal_compact as codec
    from .minimax_metal_pack import PAGE
else:
    import minimax_metal_compact as codec
    from minimax_metal_pack import PAGE


def _fixtures():
    rng = np.random.default_rng(717)
    n = PAGE * 24 // 2
    words = rng.integers(0, 256, n, dtype="<u2")
    words |= rng.integers(0, 2, n, dtype="<u2") << 15
    yield "rank_zero", words.copy()
    words |= rng.integers(0, 6, n, dtype="<u2") << 8
    yield "six_ranks", words.copy()
    words[[0, 15, 16, 511, 512, 1023, n - 1]] = [0x7FFF, 0xFFFF, 0xFF81, 0x7F80, 0xFF80, 0xF001, 0x7F01]
    yield "sparse", words.copy()
    # Full 16-word lanes and 512-word blocks of escapes, and every possible
    # bit pattern, including NaNs, signed zeros, subnormals and infinities.
    words[:65536] = np.arange(65536, dtype="<u2")
    yield "all_patterns", words
    yield "raw", np.arange(65536, dtype="<u2")
    yield "small", np.zeros(PAGE // 2, dtype="<u2")


def _counts(words):
    return np.bincount(words >> 8, minlength=256)


def _bits(values, width):
    return ((values[:, None] >> np.arange(width)) & 1).astype("u1").ravel()


def _reference(words):
    # Generate each variable-length mask from vector selections, independent
    # of SIMD lanes, atomic OR writes and GPU prefix sums.
    magnitudes = (words >> 8) & 127
    histogram = np.bincount(magnitudes, minlength=128)
    common = sorted(range(128), key=lambda k: (-histogram[k], k))[:6]
    codes = np.full(128, 6, dtype="u1")
    codes[common] = np.arange(6)
    ranks = codes[magnitudes]
    masks = np.hstack(((ranks != 0).reshape(-1, 16), (words >> 15).reshape(-1, 16)))
    offsets = []
    chunks = []
    bits = 0
    for i in range(0, words.size, 512):
        offsets.append(bits)
        group = ranks[i : i + 512]
        values = magnitudes[i : i + 512]
        chunk = np.concatenate(
            (
                group[group > 0] > 1,
                group[group > 1] > 2,
                _bits(group[group > 2] - 3, 2),
                _bits(values[group == 6], 7),
            )
        )
        chunks.append(chunk)
        bits += chunk.size
    packed = b"".join(
        (
            words.astype("u1").tobytes(),
            bytes(common) + bytes(2),
            np.packbits(masks, bitorder="little").tobytes(),
            np.asarray(offsets, dtype="<u4").tobytes(),
            np.packbits(np.concatenate(chunks), bitorder="little").tobytes(),
        )
    )
    size = (len(packed) + 4 + PAGE - 1) // PAGE * PAGE
    if size >= words.nbytes:
        return words.view("u1"), 0, 0
    return np.frombuffer(packed.ljust(size, b"\x00"), "u1"), bits, int((ranks == 6).sum())


class CompactTest(unittest.TestCase):
    def test_layout_and_prediction(self):
        for case, words in _fixtures():
            with self.subTest(case=case):
                reference, bits, escapes = _reference(words)
                counts = _counts(words)
                meta, _ = codec._plan(counts)
                self.assertEqual(codec.expected_size(counts), reference.size)
                self.assertEqual(meta.size, reference.size)
                self.assertEqual(meta.bits, bits)
                self.assertEqual(meta.escapes, escapes)
                self.assertEqual(meta.raw, case in ("raw", "small"))
                self.assertEqual(meta.size % PAGE, 0)

    def test_invalid_inputs(self):
        for counts in ([], [0] * 256, [1] * 256, [-1] * 256, [1.0] * 256, [1 << 35] * 256):
            with self.assertRaises(ValueError):
                codec.expected_size(counts)
        for args in (
            (0, 0, 0),
            (1, 0, PAGE, True),
            (8192, 1, PAGE, True),
            (8192, 0, PAGE),
            (65536, 1, 98304, False, 1),
            (65536, 0, 98305, False, 1000),
        ):
            with self.subTest(args=args), self.assertRaises(ValueError):
                codec.Packed(*args)


@unittest.skipUnless(
    sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
    "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
)
class MetalCompactTest(unittest.TestCase):
    def shared(self, size):
        import mlx.core as mx
        import torch

        data = np.frombuffer(mmap.mmap(-1, size), "u1")
        array = mx.asarray(data, copy=False)
        self.assertTrue(np.shares_memory(data, np.asarray(array)))
        return data, torch.from_dlpack(array, copy=False)

    def test_mps_roundtrip(self):
        import torch

        worker = codec.CompactCodec()
        raw, src = self.shared(PAGE * 25)
        packed, dst = self.shared(PAGE * 25)
        output = torch.empty(raw.size // 2, device="mps", dtype=torch.bfloat16)
        for case, words in _fixtures():
            with self.subTest(case=case):
                raw[: words.nbytes] = words.view("u1")
                packed.fill(0xA9)
                counts = _counts(words)
                reference, bits, escapes = _reference(words)
                meta = worker.encode(src[: words.nbytes], dst[: reference.size], counts)
                self.assertEqual((meta.size, meta.bits, meta.escapes), (reference.size, bits, escapes))
                np.testing.assert_array_equal(packed[: meta.size], reference)
                self.assertTrue((packed[meta.size :] == 0xA9).all())
                result = worker.decode(dst[: meta.size], output, meta)
                torch.mps.synchronize()
                np.testing.assert_array_equal(result.view(torch.uint8).cpu().numpy(), words.view("u1"))
        with self.assertRaises(ValueError):
            worker.encode(src, src, counts)
        with self.assertRaises(ValueError):
            worker.decode(dst, dst.view(torch.bfloat16), meta)

    def test_repeated_full_layer_on_dirty_shared_pages(self):
        import torch

        # Match the real layer size. Tiling the synthetic input keeps both
        # histogram work and the comparison temporary bounded to one MiB.
        size = 2 * 192_954_368
        tile = 1 << 20
        worker = codec.CompactCodec()
        raw, src = self.shared(size)
        packed, dst = self.shared(size)
        output = torch.empty(size // 2, device="mps", dtype=torch.bfloat16)
        rng = np.random.default_rng(1273)
        data = rng.integers(0, 65536, tile // 2, dtype="<u2")
        data &= 0x80FF
        data |= (
            rng.choice(
                np.array([60, 59, 61, 58, 57, 56, 55], dtype="<u2"),
                data.size,
                p=[0.5456, 0.1959, 0.192, 0.0498, 0.0126, 0.003, 0.0011],
            )
            << 8
        )
        repeats, remainder = divmod(size, tile)
        counts = _counts(data) * repeats + _counts(data[: remainder // 2])
        for start in range(0, size, tile):
            view = raw[start : start + tile]
            view[:] = data.view("u1")[: view.size]
        for pattern in (0x5A, 0xFF, 0xA5):
            packed.fill(pattern)
            meta = worker.encode(src, dst, counts)
            self.assertLess(meta.size * 8 / meta.words, 11)
            result = worker.decode(dst, output, meta).view(torch.uint8)
            torch.mps.synchronize()
            for start in range(0, size, tile):
                self.assertTrue(
                    np.array_equal(
                        result[start : start + tile].cpu().numpy(), raw[start : start + tile]
                    ),
                    f"Shared-bank mismatch after fill {pattern:#x} in tile at {start}",
                )


if __name__ == "__main__":
    unittest.main()

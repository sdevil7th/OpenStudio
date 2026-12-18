"""Byte-level checks of the FP32 flow format, with opt-in Apple Silicon execution."""

import mmap
import os
import sys
import unittest

import numpy as np

if __package__:
    from . import minimax_metal_flow as flow
    from . import minimax_metal_pack11 as pack11
else:
    import minimax_metal_flow as flow
    import minimax_metal_pack11 as pack11


def _fixtures():
    rng = np.random.default_rng(74)
    # Odd page count means that the literal half ends halfway through a page.
    n = 65 * pack11.PAGE // 4
    words = rng.integers(0, 7 << 24, size=n, dtype="<u4")
    yield "literal", words.copy()
    words[[0, 7, 8, 255, 256, 1023, 1024, n - 1]] = [
        0x80000000,
        0x7F800000,
        0xFF800000,
        0xFF813454,
        0x7FA10005,
        0xFF800001,
        0x80000001,
        0xFFFFFFFF,
    ]
    yield "sparse", words.copy()
    # Every high half and every low half, plus many full groups of escapes.
    words[:65536] = np.arange(65536, dtype="<u4") * 65537
    yield "dense", words
    yield "raw", rng.integers(0, 1 << 32, size=n, dtype="<u4")
    yield "small", np.zeros(pack11.PAGE // 4, dtype="<u4")


def _reference(words):
    n = words.size
    halves = words.view("<u2").reshape(-1, 2)
    hi = halves[:, 1].copy()
    counts = np.bincount(hi >> 8, minlength=256)
    common = np.argsort(counts)[-7:].astype("u1")
    escapes = n - int(counts[common].sum())
    # Seven bytes plus a zero, 32-bit offsets, 24 literal bits, three bit planes.
    length = 8 + 4 * (n // 256) + 3 * n + 3 * (n // 8) + escapes
    size = (length + pack11.PAGE - 1) // pack11.PAGE * pack11.PAGE
    if size >= words.nbytes:
        return common, flow.Packed(n, 0, words.nbytes, raw=True), words.view("u1")
    # The existing CPU encoder covers these fixtures. Drop its padding, then
    # align the combined payload once, after prefixing the literal low halves.
    upper = bytearray(pack11.max_size(hi.nbytes))
    meta = pack11.encode(hi, upper)
    if meta.raw or meta.escapes != escapes:
        raise AssertionError("Expected a compressed CPU reference")
    buf = np.zeros(size, dtype="u1")
    buf[: 2 * n] = halves[:, 0].copy().view("u1")
    buf[2 * n : length] = np.frombuffer(upper, "u1", length - 2 * n)
    return common, flow.Packed(n, escapes, size), buf


class FlowCodecTest(unittest.TestCase):
    def test_cpu_reference_including_sparse_and_dense_escapes(self):
        for case, words in _fixtures():
            with self.subTest(case=case):
                common, meta, buf = _reference(words)
                self.assertEqual(meta.raw, case in ("raw", "small"))
                self.assertEqual(meta.size, buf.size)
                self.assertEqual(meta.size % pack11.PAGE, 0)
                if meta.raw:
                    np.testing.assert_array_equal(buf, words.view("u1"))
                    continue
                self.assertEqual(meta.escapes, {"literal": 0, "sparse": 8, "dense": 249 * 256 + 1}[case])
                n = words.size
                np.testing.assert_array_equal(buf[: 2 * n].view("<u2"), words & 0xFFFF)
                upper = buf[2 * n :]
                np.testing.assert_array_equal(upper[:7], common)
                middle = 8 + n // 64
                np.testing.assert_array_equal(upper[middle : middle + n], (words >> 16) & 255)
                planes = upper[middle + n : middle + n + 3 * n // 8]
                a, b, c = np.unpackbits(planes.reshape(3, -1), axis=1, bitorder="little")
                codes = a | (b << 1) | (c << 2)
                top = upper[codes]
                tail = middle + n + planes.size
                top[codes == 7] = upper[tail : tail + meta.escapes]
                np.testing.assert_array_equal(top, words >> 24)
                self.assertFalse(upper[tail + meta.escapes :].any())

    def test_reject_invalid_metadata(self):
        for args in (
            (0, 0, 0),
            (1, 0, 16384, True),
            (4096, 1, 16384, True),
            (4096, 0, 16384),
            (65536, -1, 229376),
            (65536, 0, 229377),
        ):
            with self.subTest(args=args), self.assertRaises(ValueError):
                flow.Packed(*args)

    @unittest.skipUnless(
        sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
        "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
    )
    def test_mps_flow_roundtrip(self):
        import mlx.core as mx
        import torch

        def shared(size):
            data = np.frombuffer(mmap.mmap(-1, size), "u1")
            array = mx.asarray(data, copy=False)
            self.assertTrue(np.shares_memory(data, np.asarray(array)))
            return data, torch.from_dlpack(array, copy=False)

        codec = flow.FlowCodec()
        capacity = 66 * pack11.PAGE
        raw, src = shared(capacity)
        output, dst = shared(capacity)
        decoded = torch.empty(capacity // 4, device="mps", dtype=torch.float32)
        for case, words in _fixtures():
            with self.subTest(case=case):
                common, expected, packed = _reference(words)
                raw[: words.nbytes] = words.view("u1")
                output.fill(0xA9)
                meta = codec.encode(src[: words.nbytes], dst, common)
                self.assertEqual(meta, expected)
                np.testing.assert_array_equal(output[: meta.size], packed)
                self.assertTrue((output[words.nbytes :] == 0xA9).all())
                result = codec.decode(dst[: meta.size], decoded, meta)
                torch.mps.synchronize()
                self.assertEqual(result.dtype, torch.float32)
                np.testing.assert_array_equal(result.view(torch.uint8).cpu().numpy(), words.view("u1"))
        with self.assertRaises(ValueError):
            codec.encode(src, src, list(range(7)))
        with self.assertRaises(ValueError):
            codec.encode(src[:-4], dst, list(range(7)))
        with self.assertRaises(ValueError):
            codec.encode(src, dst, list(range(16)))
        with self.assertRaises(ValueError):
            codec.decode(dst, dst.view(torch.float32), meta)
        with self.assertRaises(ValueError):
            codec.decode(dst[: meta.size - 1], decoded, meta)


if __name__ == "__main__":
    unittest.main()

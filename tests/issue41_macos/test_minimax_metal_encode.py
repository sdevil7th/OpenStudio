"""Compare GPU and CPU encoded bytes and independently verify the decoded weights."""

import mmap
import os
import sys
import unittest

import numpy as np

if __package__:
    from . import minimax_metal_encode as gpu
    from . import minimax_metal_pack as pack12
    from . import minimax_metal_pack11 as pack11
else:
    import minimax_metal_encode as gpu
    import minimax_metal_pack as pack12
    import minimax_metal_pack11 as pack11


def _cases():
    rng = np.random.default_rng(74)
    n = 32 * 8192
    for codec, entries in ((pack11, 7), (pack12, 16)):
        for case in ("none", "sparse", "dense", "raw"):
            x = rng.integers(0, 256 * entries, n, dtype="<u2")
            if case == "sparse":
                x[[0, 7, 8, 255, 256, n - 1]] = 0xFFFF
            if case == "dense":
                # Incompressible records in otherwise compressible groups,
                # crossing every SIMD boundary and the final octet.
                x[:8192] = np.arange(8192, dtype="<u2") + 0x8000
                x[-1] = 0xFF80
            if case == "raw":
                x = np.arange(n, dtype="<u2")
            common = np.argsort(np.bincount(x.view("u1")[1::2], minlength=256))[-entries:]
            yield codec, case, x, common


class EncodeTest(unittest.TestCase):
    def test_table_and_reference_layout(self):
        for codec, case, words, common in _cases():
            with self.subTest(codec=codec.__name__, case=case):
                entries = len(common)
                table = gpu._dictionary(common.tolist())
                np.testing.assert_array_equal(table[common], np.arange(entries))
                reference = bytearray(words.nbytes)
                meta = codec.encode(words, reference)
                self.assertEqual(meta.raw, case == "raw")
                if not meta.raw:
                    np.testing.assert_array_equal(
                        table[256 : 256 + entries], np.frombuffer(reference, "u1", entries)
                    )
                    codes = table[words.view("u1")[1::2]]
                    self.assertEqual(meta.escapes, int(np.count_nonzero(codes == entries)))
                    self.assertEqual(meta.escapes, {"none": 0, "sparse": 6, "dense": 8193}[case])

    def test_reject_invalid_common(self):
        for bad in (
            [1] * 7,
            list(range(6)),
            list(range(17)),
            list(range(-1, 6)),
            list(range(250, 257)),
            np.zeros(7),
            [[1] * 7],
        ):
            with self.assertRaises(ValueError):
                gpu._dictionary(bad)

    @unittest.skipUnless(
        sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
        "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
    )
    def test_mps_roundtrip(self):
        import mlx.core as mx
        import torch

        def shared(size):
            buf = np.frombuffer(mmap.mmap(-1, size), dtype=np.uint8)
            array = mx.asarray(buf, copy=False)
            self.assertTrue(np.shares_memory(buf, np.asarray(array)))
            return buf, torch.from_dlpack(array, copy=False)

        encoder = gpu.Encoder()
        decoders = {pack11: pack11.Decoder(), pack12: pack12.Decoder()}
        size = 32 * pack12.PAGE
        raw, src = shared(size)
        packed, dst = shared(size)
        decoded = torch.empty(size // 2, device="mps", dtype=torch.bfloat16)
        for codec, case, words, common in _cases():
            with self.subTest(codec=codec.__name__, case=case):
                raw[:] = words.view("u1")
                packed.fill(0xA9)
                reference = bytearray(size)
                expected = codec.encode(words, reference)
                meta = encoder.encode(src, dst, common.astype(np.uint8))
                self.assertEqual(meta, expected)
                np.testing.assert_array_equal(
                    packed[: meta.size], np.frombuffer(reference, "u1", meta.size)
                )
                result = decoders[codec].decode(dst, decoded, meta)
                torch.mps.synchronize()
                np.testing.assert_array_equal(result.view(torch.uint8).cpu().numpy(), words.view("u1"))
        with self.assertRaises(ValueError):
            encoder.encode(src, src, list(range(7)))
        with self.assertRaises(ValueError):
            encoder.encode(src[:-2], dst, list(range(7)))


if __name__ == "__main__":
    unittest.main()

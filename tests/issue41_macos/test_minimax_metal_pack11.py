"""Independent CPU check for the optional three-plane BF16 format."""

import mmap
import os
import sys
import unittest

import numpy as np

if __package__:
    from . import minimax_metal_pack11 as pack
else:
    import minimax_metal_pack11 as pack


class Pack11Test(unittest.TestCase):
    def roundtrip(self, words):
        buf = bytearray(pack.max_size(words.nbytes))
        meta = pack.encode(words, buf)
        self.assertEqual(meta.size % pack.PAGE, 0)
        if meta.raw:
            np.testing.assert_array_equal(np.frombuffer(buf, "<u2", count=words.size), words)
            return meta
        groups = (words.size + 255) // 256
        low = 8 + 4 * groups
        bits = low + groups * 256
        tail = bits + 96 * groups
        data = np.frombuffer(buf, np.uint8, count=meta.size)
        offsets = np.frombuffer(data, "<u4", count=groups, offset=8)
        planes = np.unpackbits(data[bits:tail].reshape(3, -1), axis=1, bitorder="little")
        codes = (planes[0] | (planes[1] << 1) | (planes[2] << 2))[: words.size]
        mask = codes == 7
        end = np.cumsum(np.bincount(np.flatnonzero(mask) // 256, minlength=groups))
        self.assertEqual(offsets[0], 0)
        np.testing.assert_array_equal(offsets[1:], end[:-1])
        self.assertEqual(end[-1], meta.escapes)
        high = data[codes]
        high[mask] = data[tail : tail + meta.escapes]
        output = (high.astype("<u2") << 8) | data[low : low + words.size]
        np.testing.assert_array_equal(output, words)
        return meta

    def test_all_patterns_and_exception_cursors_across_chunks(self):
        words = np.full(pack.CHUNK_WORDS + 3, 0x3F80, dtype="<u2")
        words[:65536] = np.arange(65536, dtype="<u2")
        words[-4:] = [0xFF81, 0x8000, 0x0001, 0x7FFF]
        meta = self.roundtrip(words)
        self.assertFalse(meta.raw)
        self.assertGreater(meta.escapes, 0)

    def test_codes_and_padding(self):
        for n in (65535, 65536, 65537):
            for modulus in (1792, 1793, 65536):
                with self.subTest(n=n, modulus=modulus):
                    meta = self.roundtrip((np.arange(n) * 257 % modulus).astype("<u2"))
                    self.assertEqual(meta.raw, modulus == 65536)
                    self.assertEqual(meta.escapes > 0, modulus == 1793)

    def test_invalid_inputs(self):
        src = bytearray(32768)
        for dst in (src, bytearray(len(src) - 1), bytes(len(src))):
            with self.assertRaises(ValueError):
                pack.encode(src, dst)
        for args in ((8192, 1, 16384, True), (8192, 0, 16384, False), (65536, -1, 98304)):
            with self.assertRaises(ValueError):
                pack.Packed(*args)

    @unittest.skipUnless(
        sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
        "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
    )
    def test_mlx_shared_bank_and_mps_decode(self):
        import mlx.core as mx
        import torch

        decoder = pack.Decoder()
        n = 65537
        host = mmap.mmap(-1, pack.max_size(2 * n))
        raw = np.frombuffer(host, np.uint8)
        shared = mx.asarray(raw, copy=False)
        self.assertTrue(np.shares_memory(raw, np.asarray(shared)))
        src = torch.from_dlpack(shared, copy=False)
        dst = torch.empty(n, device="mps", dtype=torch.bfloat16)
        for modulus in (1792, 1793, 2048, 65536):
            with self.subTest(modulus=modulus):
                words = (np.arange(n) * 257 % modulus).astype("<u2")
                meta = pack.encode(words, host)
                result = decoder.decode(src, dst, meta)
                torch.mps.synchronize()
                np.testing.assert_array_equal(
                    result.view(torch.uint8).cpu().numpy(), words.view(np.uint8)
                )


if __name__ == "__main__":
    unittest.main()

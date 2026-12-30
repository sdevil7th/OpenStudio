"""Checkpoint-free slab tests. Set OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon for GPU coverage."""

import mmap
import os
import sys
import unittest

import numpy as np

if __package__:
    from . import minimax_metal_pack as pack
else:
    import minimax_metal_pack as pack


def decode_cpu(buf, meta):
    """Read the wire layout independently, including the little-endian patch list."""
    n = meta.words
    if meta.raw:
        return np.frombuffer(buf, "<u2", count=n)
    data = np.frombuffer(buf, np.uint8, count=meta.size)
    end = 16 + n + (n + 1) // 2
    pairs = data[16 + n : end]
    # Expand into alternating low/high bytes to preserve all BF16 payloads.
    output = np.empty((n, 2), dtype=np.uint8)
    output[:, 0] = data[16 : 16 + n]
    output[::2, 1] = data[pairs & 15]
    output[1::2, 1] = data[pairs[: n // 2] >> 4]
    offset = (end + 3) & ~3
    indices = np.frombuffer(data, "<u4", count=meta.escapes, offset=offset)
    values = np.frombuffer(data, "<u2", count=meta.escapes, offset=offset + 4 * meta.escapes)
    words = output.view("<u2").reshape(-1)
    words[indices] = values
    return words


class MiniMaxPackTests(unittest.TestCase):
    @unittest.skipUnless(
        sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
        "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
    )
    def test_shared_stream_wraps_without_overwriting_gpu_inputs(self):
        import torch

        if __package__:
            from . import minimax_metal_stream as stream
        else:
            import minimax_metal_stream as stream

        class Block:
            bindings = ()
            size = 16384
            dtype = torch.float32

            def __init__(self, index):
                self.index = index

            def read(self, buf):
                np.frombuffer(buf, np.float32).fill(self.index)

        blocks = [Block(i) for i in range(8)]
        stage = stream.Stream("flow", blocks, None, lambda *a, **k: None)
        stage.keep = 3
        stage.passes = 4
        try:
            stage.start()
            results = [stage.get(i).clone() for _ in range(stage.passes) for i in range(8)]
            self.assertIsNone(stage.pending)
            self.assertEqual(stage.read_bytes, (3 + 5 * stage.passes) * Block.size)
            for j, result in enumerate(results):
                np.testing.assert_array_equal(result.cpu().numpy(), j % 8)
        finally:
            stage.close()

    def roundtrip(self, words):
        capacity = pack.max_size(words.nbytes)
        buf = bytearray(b"\xa5") * (capacity + 16)
        meta = pack.encode(words, buf)
        self.assertEqual(meta.words, len(words))
        self.assertLessEqual(meta.size, capacity)
        self.assertEqual(meta.size % 16384, 0)
        self.assertEqual(buf[capacity:], b"\xa5" * 16)
        np.testing.assert_array_equal(decode_cpu(memoryview(buf)[: meta.size], meta), words)
        return meta

    def test_packed_all_bit_patterns_and_chunk_boundary(self):
        # A frequent high byte keeps this on the compressed path even when all
        # NaNs, signed zeros, subnormals and infinities occur in the same bank.
        words = np.full(pack.CHUNK_WORDS + 3, 0x3F80, dtype="<u2")
        words[:65536] = np.arange(65536, dtype="<u2")
        words[-4:] = [0xFF81, 0x8000, 0x0001, 0x7FFF]
        meta = self.roundtrip(words)
        self.assertFalse(meta.raw)
        self.assertGreater(meta.escapes, 0)

    def test_nibble_order_and_odd_tail_without_escapes(self):
        for count in (32770, 32771):
            with self.subTest(count=count):
                words = (np.arange(count) * 257 % 4096).astype("<u2")
                meta = self.roundtrip(words)
                self.assertFalse(meta.raw)
                self.assertEqual(meta.escapes, 0)

    def test_raw_fallback_for_tiny_and_high_entropy_inputs(self):
        for count in (1, 8192, 65536):
            with self.subTest(count=count):
                meta = self.roundtrip(np.arange(count, dtype="<u2"))
                self.assertTrue(meta.raw)
                self.assertEqual(meta.escapes, 0)
        # The 16-byte table pushes the packed version onto one more page,
        # eliminating any space saving for this exact length.
        self.assertTrue(self.roundtrip(np.zeros(32768, dtype="<u2")).raw)

    def test_invalid_buffers_and_metadata(self):
        for size in (0, -2, 3, pack.MAX_BYTES + 2):
            with self.subTest(size=size), self.assertRaises(ValueError):
                pack.max_size(size)
        src = bytearray(32768)
        for buf in (src, bytearray(len(src) - 1), bytes(len(src))):
            with self.assertRaises(ValueError):
                pack.encode(src, buf)
        for fields in (
            (0, 0, 16384, True),
            (8192, 1, 16384, True),
            (8192, 0, 8192, True),
            (8192, 0, 16384, False),
            (32768, -1, 49152, False),
            (32768, 0, 65000, False),
        ):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                pack.Packed(*fields)

    @unittest.skipUnless(
        sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1",
        "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon",
    )
    def test_mlx_shared_bank_and_mps_decode(self):
        import mlx.core as mx
        import torch

        self.assertTrue(torch.backends.mps.is_available())
        decoder = pack.Decoder()
        n = 65537
        host = mmap.mmap(-1, pack.max_size(2 * n))
        raw = np.frombuffer(host, np.uint8)
        shared = mx.asarray(raw, copy=False)
        self.assertTrue(np.shares_memory(raw, np.asarray(shared)))
        src = torch.from_dlpack(shared, copy=False)
        self.assertEqual(src.device.type, "mps")
        dst = torch.empty(n, device="mps", dtype=torch.bfloat16)
        # Refill after DLPack import, without rebuilding the views. A stale
        # copy in either framework would fail one of the byte comparisons.
        for modulus in (4096, 4097, 65536):
            with self.subTest(modulus=modulus):
                words = (np.arange(n) % modulus).astype("<u2")
                meta = pack.encode(words, host)
                self.assertEqual(meta.raw, modulus == 65536)
                self.assertEqual(meta.escapes > 0, modulus == 4097)
                result = decoder.decode(src, dst, meta)
                torch.mps.synchronize()
                np.testing.assert_array_equal(
                    result.view(torch.uint8).cpu().numpy(), words.view(np.uint8)
                )


if __name__ == "__main__":
    unittest.main()

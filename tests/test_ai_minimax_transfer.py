"""MiniMax Original transfer policy and exact BF16 round trips."""
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_minimax_transfer import transfer_reserve
from ai_execution_policy import GIB
from ai_minimax_codec import packed_bytes


class TransferTests(unittest.TestCase):
    def test_adaptive_reserve_is_bounded_and_keeps_pressure_margin(self):
        self.assertEqual(transfer_reserve(0, None), 3*GIB)
        self.assertEqual(transfer_reserve(32, 5*GIB), 3*GIB)
        self.assertEqual(transfer_reserve(0, 10*GIB), 2*GIB)
        self.assertEqual(transfer_reserve(50, 10*GIB), 2*GIB+100)
        self.assertEqual(transfer_reserve(GIB, 12*GIB), 3*GIB)

    def test_encoding_size_includes_exception_list_and_alignment(self):
        for n in (256, 4096*1024, 12288*4096):
            self.assertGreaterEqual(packed_bytes(n), 3*n//2 + 4 + 4*(n//128))
            self.assertEqual(packed_bytes(n) % 256, 0)
        for n in (0, 255, 257, 2**28+256):
            with self.assertRaises(ValueError):
                packed_bytes(n)

    @unittest.skipUnless(sys.platform == "win32", "Windows CUDA worker")
    def test_all_bit_patterns_and_overflow(self):
        import torch
        from ai_minimax_codec import ProjectionCodec
        if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
            self.skipTest("requires CUDA BF16")
        device = torch.device("cuda:0")
        codec = ProjectionCodec(device)
        try:
            # Space exceptions far enough apart that every possible BF16
            # bit pattern can participate in a single successful round trip.
            raw = torch.full((65536, 256), 0x3c80, dtype=torch.int16, device=device)
            raw[:, 0] = torch.arange(65536, device=device).short()
            x = raw.view(torch.bfloat16)
            storage = torch.empty(packed_bytes(x.numel()), dtype=torch.uint8, device=device)
            result = torch.empty_like(x)
            self.assertTrue(codec.encode(x, storage))
            codec.decode(storage, result)
            self.assertTrue(torch.equal(raw, result.view(torch.int16)))
            self.assertFalse(codec.encode(x.zero_(), storage))
            with self.assertRaises(ValueError):
                codec.decode(storage[:-1], result)
        finally:
            codec.close()


if __name__ == "__main__":
    unittest.main()

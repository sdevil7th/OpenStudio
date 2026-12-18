"""MiniMax Original transfer policy and exact BF16 round trips."""
import sys
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_minimax_transfer import MatrixStage, projection_groups, transfer_reserve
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
    def test_partial_placement_with_packed_spill_and_raw_fallback(self):
        import torch
        from ai_partial_offload import PartialStagePlacement
        if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
            self.skipTest("requires CUDA BF16")
        device = torch.device("cuda:0")
        nn = torch.nn
        lm = nn.Module()
        lm.model = nn.Module()
        lm.model.layers = nn.ModuleList([
            nn.Sequential(*(nn.Linear(256, 256, bias=False, dtype=torch.bfloat16)
                            for _ in range(7))) for _ in range(10)])
        lm.lm_head = nn.Identity()
        self.assertIsNone(projection_groups([nn.Sequential(lm.model.layers[0], nn.Linear(1, 1))]))
        with torch.no_grad():
            for i, w in enumerate(lm.parameters()):
                w.fill_(1 / 256)
                w[:, i] = -1 / 256
        addresses = [p.data_ptr() for p in lm.parameters()]
        pipe = SimpleNamespace(language_model=lm, rvq_depth_decoder=nn.Identity(),
                               transformer=nn.Identity(), vocoder=nn.Identity(), condition_encoder=nn.Identity())
        bank = SimpleNamespace(move_module=lambda m, d: m.to(d), close=lambda: None,
                               read_into=lambda p, out: out.copy_(p))
        stage = MatrixStage(projection_groups(lm.model.layers), {})
        plan = SimpleNamespace(use_stream=True, kv_bytes=0, vocab_savings_bytes=0, resident_blocks=9)
        owner = PartialStagePlacement(pipe, plan, device, disk_store=bank, transfer=stage)
        x = torch.ones((2, 256), dtype=torch.bfloat16, device=device)
        try:
            with torch.inference_mode(), patch("ai_minimax_transfer.host_available", return_value=12*GIB):
                expected = x
                for p in lm.parameters():
                    expected = nn.functional.linear(expected, p.to(device))
                for raw in (False, True):
                    size = 256*256*2 if raw else packed_bytes(256*256)
                    budget = 2*GIB + 9*7*size
                    owner.transfer_bytes = 0
                    with patch("ai_minimax_transfer.device_budget", return_value=budget):
                        if raw:
                            with patch("ai_minimax_transfer.ProjectionCodec", side_effect=OSError):
                                owner.activate("ar")
                        else:
                            owner.activate("ar")
                    self.assertEqual(stage.stats["residentBlocks"], 9)
                    self.assertEqual(stage.details["prefetchStagingBytes"], 0)
                    self.assertEqual(stage.stats["verifiedMatrices"], 0 if raw else 70)
                    self.assertEqual(stage.stats["rawStreamedMatrices"], 7 if raw else 0)
                    for _ in range(3):
                        actual = x
                        for block in lm.model.layers:
                            actual = block(actual)
                        self.assertTrue(torch.equal(actual, expected))
                    self.assertEqual(owner.transfer_bytes, 3*7*size)
                    last = lm.model.layers[-1][-1]
                    with self.assertRaises(RuntimeError):
                        last(x[:, :-1])
                    self.assertEqual(last.weight.data_ptr(), addresses[-1])
                    with patch("torch.cuda.empty_cache", wraps=torch.cuda.empty_cache) as release_cache:
                        owner.activate("transformer")
                        release_cache.assert_called_once()
                        owner.activate("vocoder")
                        self.assertEqual(release_cache.call_count, 2)
                    self.assertFalse(stage.handles)
                    self.assertEqual([p.data_ptr() for p in lm.parameters()], addresses)
        finally:
            owner.close()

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

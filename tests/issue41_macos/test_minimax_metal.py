"""CPU contract checks for the Metal diagnostic. No checkpoints or downloads."""

import mmap
import tempfile
import unittest
from array import array
from pathlib import Path
from unittest.mock import patch

try:
    import psutil  # noqa: F401 - Also required by the benchmark supervisor.
    import torch
    import torch.nn.functional as F
except ImportError:
    torch = None
else:
    if __package__:
        from . import minimax_metal as probe
    else:
        import minimax_metal as probe


@unittest.skipIf(torch is None, "Requires torch and psutil")
class MiniMaxMetalTests(unittest.TestCase):
    def test_independent_request_order_and_abort_on_first_worker_failure(self):
        from types import SimpleNamespace

        args = SimpleNamespace(output=Path("a.wav"))
        scratch = Path("scratch")
        for returns in ([9], [0, 11], [0, 0]):
            with (
                patch.object(probe, "supervise", side_effect=returns) as run,
                patch.object(probe, "report"),
            ):
                self.assertEqual(probe.sequence(args, scratch), returns[-1])
                self.assertEqual(
                    [c.kwargs["take"] for c in run.call_args_list],
                    [(args.output, 123), (Path("a-124.wav"), 124)][: len(returns)],
                )

    def test_section_order_independent_of_file_order(self):
        group = probe.language_group
        base = "model.layers.11."
        for item in ("self_attn.o_proj", "input_layernorm", "post_attention_layernorm"):
            self.assertEqual(group(base + item + ".weight", True), (44, base[:-1]))
        for offset, item in enumerate(("mlp.gate_proj", "mlp.up_proj", "mlp.down_proj"), 1):
            self.assertEqual(group(base + item + ".weight", True), (44 + offset, base + item))
            self.assertEqual(group(base + item + ".weight", False), (11, base[:-1]))
        for key in (
            base + "mlp.out.weight",
            "model.layers.36.self_attn.k_proj.weight",
            base + "unknown",
        ):
            with self.assertRaises(ValueError):
                group(key, True)

    def test_bad_second_take_publishes_neither_and_preserves_foreign_files(self):
        import hashlib

        import numpy as np

        try:
            import soundfile  # noqa: F401
        except ImportError:
            self.skipTest("Requires SoundFile")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            paths = probe.output_paths(folder / "render.wav", True)
            self.assertEqual(paths[1], folder / "render-124.wav")
            a = np.full((2, 220160), 0.25, dtype=np.float32)
            b = -a
            expected = hashlib.sha256(a.T.astype("<f4").tobytes()).hexdigest()
            with (
                patch.dict(probe.SEED_PCM, {123: expected, 124: expected}),
                patch.object(probe, "report"),
            ):
                with self.assertRaisesRegex(ValueError, "seed 124"):
                    probe.write_takes(paths, (123, 124), (a, b), {}, True)
                self.assertFalse(list(folder.iterdir()))
                partial = paths[1].with_suffix(".partial")
                partial.write_bytes(b"other")
                with self.assertRaises(FileExistsError):
                    probe.write_takes(paths, (123, 124), (a, b), {}, True)
                self.assertEqual(partial.read_bytes(), b"other")
                self.assertFalse(paths[0].exists())

    def test_mapped_row_slice_is_private_and_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "weights"
            offset = mmap.ALLOCATIONGRANULARITY - 4
            original = bytes(offset) + array("f", range(8)).tobytes()
            path.write_bytes(original)
            weight = probe.Weight(path, offset, (4, 2), torch.float32, 32)
            rows = weight.map(1, 3)
            torch.testing.assert_close(rows, torch.tensor([[2.0, 3.0], [4.0, 5.0]]))
            rows.zero_()
            del rows  # Close the mapping before Windows removes the file.
            self.assertEqual(path.read_bytes(), original)
            for start, stop in [(-1, 1), (2, 2), (1, 5)]:
                with self.assertRaises(ValueError):
                    weight.map(start, stop)

    def test_split_block_reads_page_padding_and_binds_in_parameter_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp) / "a", Path(tmp) / "b"
            page = 16384
            first.write_bytes(bytes(page - 4) + array("f", [1, 2, 3, 4]).tobytes())
            second.write_bytes(bytes(page + 12) + array("f", [5, 6]).tobytes())
            params = [torch.nn.Parameter(torch.empty(0)) for _ in range(3)]
            weights = [
                probe.Weight(first, page - 4, (1, 2), torch.float32, 8),
                probe.Weight(first, page + 4, (1, 2), torch.float32, 8),
                probe.Weight(second, page + 12, (1, 2), torch.float32, 8),
            ]
            bindings = list(zip(params, weights, strict=True))
            slab = probe.Slab(None, bindings[::-1])
            self.assertEqual(slab.size, 3 * page)
            buffer = bytearray(slab.size)
            with patch.object(probe, "read_uncached") as uncached:
                slab.read(buffer)
            self.assertEqual(uncached.call_count, 2)
            slab.bind(torch.frombuffer(buffer, dtype=torch.float32))
            torch.testing.assert_close(torch.cat(params), torch.arange(1.0, 7.0).view(3, 2))

    def test_short_source_cannot_reuse_bytes_from_a_previous_layer(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "truncated"
            path.write_bytes(bytes(12))
            weight = probe.Weight(path, 8, (2,), torch.float32, 8)
            slab = probe.Slab(None, [(None, weight)])
            stale = bytearray([99]) * slab.size
            with patch.object(probe, "read_uncached"), self.assertRaisesRegex(ValueError, "block range"):
                slab.read(stale)

    def test_grouped_bf16_attention_matches_causal_cpu_reference(self):
        rng = torch.Generator().manual_seed(41)
        q, k, v = [torch.randn(2, heads, 5, 8, generator=rng).bfloat16() for heads in (4, 2, 2)]
        expected = F.scaled_dot_product_attention(
            q.float(),
            k.float().repeat_interleave(2, dim=1),
            v.float().repeat_interleave(2, dim=1),
            is_causal=True,
            scale=0.25,
        )
        with probe.stable_attention():
            actual = F.scaled_dot_product_attention(q, k, v, is_causal=True, enable_gqa=True, scale=0.25)
        torch.testing.assert_close(actual, expected.bfloat16())

    def test_failed_request_restores_attention(self):
        original = F.scaled_dot_product_attention
        with self.assertRaisesRegex(RuntimeError, "cancelled"):
            with probe.stable_attention():
                self.assertIsNot(F.scaled_dot_product_attention, original)
                raise RuntimeError("cancelled")
        self.assertIs(F.scaled_dot_product_attention, original)


if __name__ == "__main__":
    unittest.main()

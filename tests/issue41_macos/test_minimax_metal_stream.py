"""Opt-in checks for the staged MiniMax benchmark with small, synthetic layers."""

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

ENABLED = sys.platform == "darwin" and os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1"
if ENABLED:
    import torch

    if __package__:
        from . import minimax_metal_stream as stream
    else:
        import minimax_metal_stream as stream


class Block:
    bindings = ()
    size = 1 << 20

    def __init__(self, i, flow):
        self.dtype = torch.float32 if flow else torch.bfloat16
        self.data = np.random.default_rng(i).integers(0, 256, self.size, dtype=np.uint8)
        high = self.data[self.dtype.itemsize - 1 :: self.dtype.itemsize]
        high %= (7, 13, 253)[i % 3]
        high[:256] = np.arange(256, dtype=np.uint8)

    def read(self, buf):
        buf[: self.size] = self.data.tobytes()


@unittest.skipUnless(ENABLED, "Opt in with OPENSTUDIO_TEST_MLX_METAL=1 on Apple Silicon")
class StreamingTest(unittest.TestCase):
    def test_demote_after_pending_read_and_reuse_exact_pages(self):
        # First pending read cannot be reordered. Force pressure after a
        # promotion, then require the reinserted layers on all later passes.
        from types import SimpleNamespace

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            blocks = [Block(i, False) for i in range(12)]
            events = []

            def log(name, **data):
                events.append((name, data))

            records = stream.prepare(blocks, folder, log, entropy=True)
            stage = stream.Stream(
                "qwen", blocks, folder, log, records, adaptive=True, tuned=True, sections=True
            )
            stage.keep = 5
            stage.passes = 8
            try:
                healthy = SimpleNamespace(available=4 * stream.GIB)
                low = SimpleNamespace(available=stream.GIB)
                with (
                    patch.object(stage, "budgets", return_value=(stream.GIB, stream.GIB, False)),
                    patch.object(stream.psutil, "virtual_memory", return_value=healthy) as info,
                ):
                    stage.start()
                    expected = sum(stage.sizes)
                    for k in range(1, stage.passes + 1):
                        if k == 6:
                            self.assertEqual(len(stage.promoted), 2)
                            info.return_value = low
                        if k > 1:
                            expected += stage.disk_bytes()
                        for i, b in enumerate(blocks):
                            result = stage.get(i).view(torch.uint8).cpu().numpy()
                            np.testing.assert_array_equal(result, b.data)
                        if k == 6:
                            [record] = [d for name, d in events if name == "demote"]
                            self.assertEqual(len(record["layers"]), 2)
                            expected += record["restoredBytes"]
                            self.assertEqual(record["calls"], 6)
                            self.assertEqual(len(stage.resident), stage.keep)
                            self.assertEqual(stage.streamed, sorted(stage.streamed))
                    self.assertEqual(stage.read_bytes, expected)
                    self.assertIsNone(stage.pending)
            finally:
                stage.close()

    def test_arena_bank_does_not_alias_static_weights(self):
        from types import SimpleNamespace

        if __package__:
            from . import minimax_metal as probe
        else:
            import minimax_metal as probe
        lm = {
            "model.norm.weight": SimpleNamespace(length=8),
            "lm_head.weight": SimpleNamespace(shape=(168059, 2)),
        }
        entries = {
            "language_model": lm,
            "rvq_depth_decoder": {
                "audio_embeddings.weight": SimpleNamespace(length=42),
                "test.weight": SimpleNamespace(length=10),
            },
        }
        arena = probe.LanguageArena(entries, 8192)
        with self.assertRaises(ValueError):
            arena.put(torch.ones(4, dtype=torch.float32))
        inputs = [torch.arange(n, dtype=torch.float32).to(torch.bfloat16) for n in (4, 5, 16389 * 2)]
        views = [arena.put(x) for x in inputs]
        arena.bank.fill_(-42)
        self.assertEqual(arena.used, arena.storage.numel())
        for src, dst in zip(inputs, views, strict=True):
            self.assertTrue(torch.equal(src, dst.cpu()))

    def test_partial_cache_joins_the_correct_suffix(self):
        mib = 1 << 20
        self.assertEqual(stream.cache_extent(265 * mib, 145 * mib, True), 128 * mib)
        self.assertEqual(stream.cache_extent(265 * mib, 145 * mib, False), 0)
        self.assertEqual(stream.cache_extent(265 * mib, 63 * mib, True), 0)
        self.assertEqual(stream.cache_extent(265 * mib, 266 * mib, True), 265 * mib)
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            blocks = [Block(i, False) for i in range(4)]

            def log(*args, **kwargs):
                pass

            records = stream.prepare(blocks, folder, log, dense=True)
            stage = stream.Stream("qwen", blocks, folder, log, records, adaptive=True, host_cache=True)
            try:
                size = stage.sizes[1]
                raw = (folder / "1.bin").read_bytes()
                n = 16384
                stage.cached[1] = np.frombuffer(raw, dtype=np.uint8, count=n).copy()
                with (folder / "1.bin").open("r+b") as f:
                    f.write(bytes(n))
                got = stage.read(1, stream.Shared(size))
                self.assertEqual(got.raw[:], raw)
                self.assertEqual(stage.read_bytes, size - n)
                self.assertEqual(stage.cache_bytes, n)
            finally:
                stage.close()

    def test_budget_and_swap_veto(self):
        gib = stream.GIB
        for available, rss, driver, swap in ((2, 1, 1, 0), (4, 7.9, 1, 0), (4, 1, 9, 0), (4, 1, 1, 1)):
            self.assertEqual(
                stream.capacity_for_growth(available * gib, rss * gib, driver * gib, 12 * gib, swap), 0
            )
        self.assertGreater(stream.capacity_for_growth(3 * gib, 5 * gib, 6 * gib, 12 * gib, 0), gib // 2)

    def test_host_cache_disk_accounting_pressure_and_recheck(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            blocks = [Block(i, False) for i in range(8)]
            events = []

            def log(name, **data):
                events.append((name, data))

            records = stream.prepare(blocks, folder, log, dense=True)
            stage = stream.Stream("qwen", blocks, folder, log, records, adaptive=True, host_cache=True)
            stage.keep = 3
            stage.passes = 10
            free = (0, stream.GIB, False)
            low = (0, 0, True)
            try:
                # Veto once at allocation, cache on the next three healthy
                # observations, use the cache, then force eviction.
                with patch.object(stage, "budgets", side_effect=[free] * 3 + [low] + [free] * 5 + [low]):
                    stage.start()
                    for _ in range(stage.passes):
                        for i, b in enumerate(blocks):
                            result = stage.get(i).view(torch.uint8).cpu().numpy()
                            np.testing.assert_array_equal(result, b.data)
                    self.assertEqual(
                        [(n, d["calls"]) for n, d in events if n in ("cache", "evict")],
                        [("cache", 7), ("evict", 9)],
                    )
                    cached = next(d["layer"] for n, d in events if n == "cache")
                    self.assertEqual(stage.cache_bytes, stage.sizes[cached])
                    self.assertEqual(
                        stage.read_bytes + stage.cache_bytes,
                        sum(stage.sizes)
                        + (stage.passes - 1) * sum(stage.sizes[j] for j in stage.streamed),
                    )
                    self.assertFalse(stage.cached)
            finally:
                stage.close()

    def test_full_histogram_and_changed_bit(self):
        stats = stream.LayerStats()
        for width in (2, 4):
            size = 5 * 16384
            a = np.random.default_rng(width).integers(0, 256, size, dtype=np.uint8)
            x = torch.from_numpy(a).to("mps")
            np.testing.assert_array_equal(
                stats.histogram(x, width), np.bincount(a[width - 1 :: width], minlength=256)
            )
            y = x.clone()
            self.assertTrue(stats.equal(x, y))
            y[-1] ^= 1
            self.assertFalse(stats.equal(x, y))

    def test_ordered_refills_across_bank_replacement(self):
        from dataclasses import asdict

        for flow in (False, True):
            with tempfile.TemporaryDirectory() as tmp, self.subTest(flow=flow):
                blocks = [Block(i, flow) for i in range(12)]
                folder = Path(tmp)

                def log(*args, **kwargs):
                    pass

                name = "flow" if flow else "qwen"
                records = stream.prepare(blocks, folder, log, flow=flow, entropy=not flow)
                layouts = {name: [(stream.layout_id(r), asdict(r)) for r in records]}
                self.assertEqual(stream.unpack_layouts(layouts)[name], tuple(records))
                stage = stream.Stream(
                    name, blocks, folder, log, records, adaptive=True, tuned=True, sections=not flow
                )
                stage.keep = 5
                stage.passes = 9
                try:
                    with patch.object(stage, "budgets", return_value=(stream.GIB, stream.GIB, False)):
                        stage.start()
                        reads = sum(stage.sizes)
                        for k in range(stage.passes):
                            if k:
                                reads += stage.disk_bytes()
                            result = [stage.get(i).clone() for i in range(len(blocks))]
                            for block, x in zip(blocks, result, strict=True):
                                np.testing.assert_array_equal(
                                    x.view(torch.uint8).cpu().numpy(), block.data
                                )
                        self.assertGreater(len(stage.resident), stage.keep)
                        self.assertEqual(stage.read_bytes, reads)
                        self.assertIsNone(stage.pending)
                finally:
                    stage.close()

    def test_streamed_results_and_reads_after_promotion(self):
        for flow in (True, False):
            with tempfile.TemporaryDirectory() as tmp, self.subTest(flow=flow):
                blocks = [Block(i, flow) for i in range(8)]
                events = []

                def log(name, *, events=events, **data):
                    events.append((name, data))

                folder = Path(tmp)
                records = stream.prepare(blocks, folder, log, dense=True, flow=flow)
                if not flow:
                    self.assertIsInstance(records[0], stream.compact.Packed)
                    self.assertIsInstance(records[1], stream.pack.Packed)
                self.assertTrue(records[2].raw)
                stage = stream.Stream(
                    "flow" if flow else "qwen", blocks, folder, log, records, adaptive=True
                )
                stage.keep = 3
                stage.passes = 11
                try:
                    with patch.object(stream, "capacity_for_growth", return_value=stream.GIB):
                        stage.start()
                        reads = sum(stage.sizes)
                        for k in range(stage.passes):
                            if k:
                                reads += sum(stage.sizes[i] for i in stage.streamed)
                            result = [stage.get(i).clone() for i in range(len(blocks))]
                            for b, x in zip(blocks, result, strict=True):
                                np.testing.assert_array_equal(x.view(torch.uint8).cpu().numpy(), b.data)
                    self.assertEqual(stage.read_bytes, reads)
                    self.assertEqual(len(stage.resident), 6)
                    self.assertIsNone(stage.pending)
                    self.assertEqual([d["calls"] for n, d in events if n == "promote"], [4, 7, 10])
                finally:
                    stage.close()


if __name__ == "__main__":
    unittest.main()

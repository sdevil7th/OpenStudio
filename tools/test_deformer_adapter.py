"""Offline tests. DEFORMER_TEST_CODE_ROOT enables the pinned official tensor tests."""
from pathlib import Path
from types import SimpleNamespace
import hashlib
import os
import tempfile
import unittest
from unittest.mock import patch

import deformer_adapter as adapter


class AdapterTests(unittest.TestCase):
    def test_interval_uses_source_frames(self):
        source = SimpleNamespace(frames=48001, samplerate=48000)
        self.assertEqual(adapter._interval(source, 0.25, 0.5), (12000, 24000))
        self.assertEqual(adapter._interval(source, 1.0, None), (48000, 1))
        self.assertEqual(adapter._interval(source, 0.4999 / 48000, 1 / 48000), (0, 1))
        self.assertEqual(adapter._interval(source, 0.5001 / 48000, 1 / 48000), (1, 1))
        for offset, duration in ((-0.1, 1), (float("nan"), None), (2, None), (0, 0),
                                 (0, -2), (0, float("inf")), (0, 0.000001), (1, 2 / 48000)):
            with self.subTest(offset=offset, duration=duration), self.assertRaises(ValueError):
                adapter._interval(source, offset, duration)

    def test_missing_remote_and_damaged_checkpoint_rejected_before_load(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for value in ("https://example.invalid/deformer_m.pt", folder / "missing.pt"):
                with self.assertRaises(ValueError):
                    adapter._verify_checkpoint(value)
            damaged = folder / "deformer_m.pt"
            damaged.write_bytes(b"bad")
            with patch.dict(adapter.CHECKPOINTS, {damaged.name: (3, "0" * 64)}):
                with self.assertRaisesRegex(ValueError, "verification failed"):
                    adapter._verify_checkpoint(damaged)

    def test_modified_code_not_executed(self):
        with tempfile.TemporaryDirectory() as tmp:
            package = Path(tmp) / "deformer"
            package.mkdir()
            (package / "__init__.py").write_text("raise AssertionError('unexpected import')")
            with self.assertRaisesRegex(ValueError, "code verification"):
                adapter._upstream(tmp)

    def test_selection_and_exclusive_publication(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for requested in ([], ["drums", "drums"], ["other"], ["../bass"]):
                with self.assertRaises(ValueError):
                    adapter.separate("not read", folder, "not loaded", stems=requested)
            (folder / "bass.wav").write_bytes(b"keep")
            files = {k: folder / (k + ".tmp") for k in ("drums", "bass")}
            for file in files.values():
                file.write_bytes(b"data")
            with self.assertRaises(FileExistsError):
                adapter._publish(files, {k: folder / (k + ".wav") for k in files})
            self.assertFalse((folder / "drums.wav").exists())
            self.assertEqual((folder / "bass.wav").read_bytes(), b"keep")

    def test_rocm_progress_does_not_call_an_amd_device_cuda(self):
        torch = SimpleNamespace(version=SimpleNamespace(hip="7.2.0"))
        self.assertEqual(adapter._device_name(torch, "cuda:0"), "ROCm")
        self.assertEqual(adapter._device_name(torch, "cpu"), "CPU")
        torch.version.hip = None
        self.assertEqual(adapter._device_name(torch, "cuda"), "CUDA")

    def test_device_selection_keeps_cpu_explicit(self):
        torch = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: True),
                                version=SimpleNamespace(hip="7.0"),
                                backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: True)))
        self.assertEqual(adapter._device(torch, "cpu"), "cpu")
        self.assertEqual(adapter._device(torch, "auto"), "cuda")
        self.assertEqual(adapter._device(torch, "rocm"), "cuda")
        torch.version.hip = None
        with self.assertRaises(RuntimeError):
            adapter._device(torch, "rocm")
        torch.cuda.is_available = lambda: False
        with patch.object(adapter, "_metal_capacity", return_value=16*1024**3):
            self.assertEqual(adapter._device(torch, "auto"), "cpu")
            self.assertEqual(adapter._device(torch, "mps"), "mps")
        with patch.object(adapter, "_metal_capacity", return_value=32*1024**3):
            self.assertEqual(adapter._device(torch, "auto"), "mps")
        torch.backends.mps.is_available = lambda: False
        self.assertEqual(adapter._device(torch, "auto"), "cpu")
        with self.assertRaises(RuntimeError):
            adapter._device(torch, "mps")


@unittest.skipUnless(os.getenv("DEFORMER_TEST_CODE_ROOT"), "requires the pinned local upstream code")
class TensorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import torch
        import soundfile
        import numpy
        cls.torch, cls.sf, cls.np = torch, soundfile, numpy
        cls.root = os.environ["DEFORMER_TEST_CODE_ROOT"]
        cls.upstream = adapter._upstream(cls.root)
        cls.addClassCleanup(torch.set_num_threads, torch.get_num_threads())
        torch.set_num_threads(2)

    def test_real_small_network_and_trimmed_input(self):
        # Random tiny weights exercise the official STFT, network and decoder.
        # This checks tensor/file integrity, never separation quality.
        api = self.upstream
        with tempfile.TemporaryDirectory() as tmp:
            folder, rate = Path(tmp), 48000
            checkpoint = folder / "test-network.pt"
            with self.torch.random.fork_rng(devices=[]):
                self.torch.manual_seed(11)
                cfg = api.DeFormerConfig(dims=[4, 16, 32], slot_width=32, n_demix_layers=1,
                                         nfft=1024, hop_size=512)
                api.export_checkpoint(api.DeFormer(cfg), checkpoint)
            pin = (checkpoint.stat().st_size, hashlib.sha256(checkpoint.read_bytes()).hexdigest())
            samples = self.np.full((rate * 2, 2), self.np.nan, dtype="float32")
            samples[12000:36001] = self.np.random.default_rng(12).normal(0, .04, (24001, 2))
            source = folder / "input.wav"
            self.sf.write(source, samples, rate, subtype="FLOAT")
            events = []
            with patch.dict(adapter.CHECKPOINTS, {checkpoint.name: pin}):
                result = adapter.separate(source, folder / "output", checkpoint,
                    device=os.environ.get("DEFORMER_TEST_DEVICE", "cpu"), code_root=self.root,
                    offset=.25, duration=24001/rate, progress=lambda p, msg: events.append(p))
            self.assertEqual(tuple(result), adapter.STEMS)
            self.assertEqual(sorted(events), events)
            self.assertEqual(events[-1], 1.0)
            for path in result.values():
                audio, sample_rate = self.sf.read(path)
                self.assertEqual((audio.shape, sample_rate), ((24001, 2), rate))
                self.assertEqual(self.sf.info(path).subtype, "FLOAT")
                self.assertTrue(self.np.isfinite(audio).all())

    def test_attention_slices_only_independent_batch_rows(self):
        layers = self.upstream.model.layers
        torch = self.torch
        holder = torch.nn.Module()
        holder.attn = layers.ResidualAttention(64, 2, 384, num_heads=2).eval()
        with torch.inference_mode():
            # Score matrices exceed the slice threshold, forcing multiple calls.
            x = torch.randn(12, 768, 64)
            expected = holder.attn(x)
            calls = []
            holder.attn.register_forward_hook(lambda _m, args, _y: calls.append(tuple(args[0].shape)))
            adapter._bound_inference(holder)
            actual = holder.attn(x.clone())
            self.assertGreater(len(calls), 1)
            self.assertTrue(all(shape[1:] == (768, 64) for shape in calls))
            torch.testing.assert_close(actual, expected, atol=1e-6, rtol=1e-5)

    def test_bounded_inference_matches_all_twelve_upstream_outputs(self):
        torch, api = self.torch, self.upstream
        with torch.inference_mode(), torch.random.fork_rng(devices=[]):
            torch.manual_seed(803)
            cfg = api.DeFormerConfig(dims=[4, 16, 32], slot_width=32, n_demix_layers=1,
                                     nfft=1024, hop_size=512)
            model = api.DeFormer(cfg).eval()
            # Make the residual branches participate even before training.
            for layer in model.modules():
                if isinstance(layer, torch.nn.Linear) and not torch.count_nonzero(layer.weight):
                    torch.nn.init.normal_(layer.weight, std=0.03)
            source = torch.randn(1, 2, cfg.segment_samples)
            expected = model(source)
            adapter._bound_inference(model, budget=1024**2)
            torch.testing.assert_close(model(source), expected, atol=2e-5, rtol=2e-4)

    def test_overlap_alignment_matches_upstream_across_block_edges(self):
        # Identity slots isolate window boundaries and resampling from learned weights.
        torch, api = self.torch, self.upstream

        class IdentitySlots(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.cfg = api.DeFormerConfig()
                self.anchor = torch.nn.Parameter(torch.zeros(1))

            def forward(self, wave):
                return wave[:, None].expand(-1, len(adapter.STEMS), -1, -1)

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for rate in (44100, 48000):
                samples = self.np.zeros((rate * 13 + 5, 2), dtype="float32")
                samples[[0, 4*rate-1, 8*rate, len(samples)-1], 0] = .8
                samples[[33, 4*rate, 8*rate+1, len(samples)-12], 1] = -.5
                source = folder / "input.wav"
                self.sf.write(source, samples, rate, subtype="FLOAT")
                output = folder / "drums.wav"
                model = IdentitySlots()
                reference = api.Separator(model).separate(torch.from_numpy(samples.T.copy()), rate,
                                                           stems=["drums"])["drums"].numpy().T
                with self.sf.SoundFile(source) as stream, patch.object(adapter, "_BLOCK_SECONDS", 4):
                    adapter._render(model, api, stream, {"drums": output}, lambda *_: None, 0, len(samples))
                actual, actual_rate = self.sf.read(output)
                self.assertEqual(actual_rate, rate)
                self.np.testing.assert_allclose(actual, reference, atol=1e-5, rtol=0)


if __name__ == "__main__":
    unittest.main()

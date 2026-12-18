"""Deterministic stem I/O and repeated-window checks. Listening is separate."""
import importlib.util
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import stem_separator as worker


class PcmInputTests(unittest.TestCase):
    def test_native_rate_wav_uses_exact_samples_and_preserves_input_precision(self):
        import numpy as np
        import soundfile as sf
        fallback = Mock()
        engine = NS(sample_rate=44100, prepare_mix=fallback)
        worker.configure_pcm_input(engine)
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "source.wav")
            for subtype, depth in (("PCM_16", 16), ("PCM_24", 24), ("PCM_32", 32), ("FLOAT", 32), ("DOUBLE", 32)):
                for channels in (1, 2):
                    with self.subTest(subtype=subtype, channels=channels):
                        wave = np.sin(np.arange(channels * 257).reshape(257, channels) * .07)
                        sf.write(path, wave, 44100, subtype=subtype)
                        expected = sf.read(path, dtype="float32", always_2d=True)[0].T
                        if channels == 1:
                            expected = np.repeat(expected, 2, axis=0)
                        np.testing.assert_array_equal(engine.prepare_mix(path), expected)
                        self.assertEqual((engine.input_subtype, engine.input_bit_depth), (subtype, depth))
            fallback.assert_not_called()

    def test_resampled_multichannel_compressed_and_non_path_sources_stay_upstream(self):
        import numpy as np
        import soundfile as sf
        fallback = Mock(return_value=object())
        engine = NS(sample_rate=44100, prepare_mix=fallback)
        worker.configure_pcm_input(engine)
        with tempfile.TemporaryDirectory() as directory:
            for name, rate, channels in (("resample.wav", 48000, 1), ("surround.wav", 44100, 6),
                                         ("lossless.flac", 44100, 2)):
                path = str(Path(directory) / name)
                sf.write(path, np.zeros((40, channels)), rate)
                self.assertIs(engine.prepare_mix(path), fallback.return_value)
            self.assertIs(engine.prepare_mix(np.zeros(3)), fallback.return_value)
            self.assertIs(engine.prepare_mix(str(Path(directory) / "missing.wav")), fallback.return_value)
            self.assertEqual(fallback.call_count, 5)

    def test_dispatch_uses_selected_writer_and_silent_path(self):
        import numpy as np
        import soundfile as sf
        with tempfile.TemporaryDirectory() as directory:
            def write(name, samples):
                sf.write(Path(directory) / name, samples, 44100)

            engine = NS(write_audio=Mock(), write_audio_soundfile=Mock(side_effect=write),
                        write_audio_pydub=Mock(side_effect=write), output_dir=directory, sample_rate=44100)
            worker.configure_roformer_output(engine, direct_writer=True)
            for use_soundfile in (True, False):
                engine.use_soundfile = use_soundfile
                engine.write_audio("source.wav", np.full((40, 2), .5))
            engine.write_audio("silent.wav", np.zeros((40, 2)))
            self.assertEqual(sf.info(str(Path(directory) / "silent.wav")).frames, 40)
            self.assertEqual(engine.write_audio_pydub.call_count, 1)
            self.assertEqual(engine.write_audio_soundfile.call_count, 1)


@unittest.skipUnless(importlib.util.find_spec("torch"), "requires the pinned Torch runtime")
class RepeatedTailTests(unittest.TestCase):
    def test_bounded_metal_attention_keeps_all_keys_and_preserves_band_order(self):
        from ai_attention_policy import _roformer_metal_sdpa
        calls = []

        class Band:
            ndim = 4

            def __init__(self, size):
                self.shape = (size, 8, 1101, 64)

            def element_size(self):
                return 4

            def __getitem__(self, span):
                return range(self.shape[0])[span]

        def attention(q, k, v):
            self.assertEqual(q, k)
            self.assertEqual(q, v)
            calls.append(len(q))
            return list(q)

        def cat(outputs, dim):
            self.assertEqual(dim, 0)
            return [i for out in outputs for i in out]

        torch = NS(nn=NS(functional=NS(scaled_dot_product_attention=attention)), cat=cat,
                   mps=NS(synchronize=Mock()))
        q = Band(62)
        self.assertEqual(_roformer_metal_sdpa(torch, q, q, q), list(range(62)))
        self.assertEqual(calls, [4] * 15 + [2])
        self.assertEqual(torch.mps.synchronize.call_count, 16)

    def test_short_metal_attention_is_unchanged(self):
        import torch
        from ai_attention_policy import _roformer_metal_sdpa
        tensors = [torch.randn(8, 4, 12, 64) for _ in range(3)]
        expected = torch.nn.functional.scaled_dot_product_attention(*tensors)
        self.assertTrue(torch.equal(_roformer_metal_sdpa(torch, *tensors), expected))

    def test_unchanged_overlap_add_deduplicates_only_the_last_identical_tensor(self):
        import torch

        class Model(torch.nn.Module):
            calls = 0

            def forward(self, part):
                self.calls += 1
                return part + 1

        model = Model().eval()
        engine = NS(overlap=8, pitch_shift=0, model_run=model, model_data_cfgdict=NS(audio=NS(sample_rate=1)))
        mix = torch.arange(52, dtype=torch.float32).reshape(2, 26)

        def demix(samples):
            # Window size 13, stride 8 gives starts [0, 8, 13, 13].
            return torch.stack([engine.model_run(samples[:, i:i+13]) for i in (0, 8, 13, 13)])

        expected = demix(mix)
        model.calls = 0
        result = worker._demix_windows(engine, demix, mix, 13, True)
        self.assertTrue(torch.equal(expected, result))
        self.assertEqual(model.calls, 3)
        self.assertIs(engine.model_run, model)
        worker._demix_windows(engine, demix, mix, 13, True)
        self.assertEqual(model.calls, 6)
        model.train()
        worker._demix_windows(engine, demix, mix, 13, True)
        self.assertEqual(model.calls, 10)

        def unequal(samples):
            for i in (0, 8, 13, 12):
                engine.model_run(samples[:, i:i+13])
            raise RuntimeError("cancelled")

        model.eval()
        with self.assertRaisesRegex(RuntimeError, "cancelled"):
            worker._demix_windows(engine, unequal, mix, 13, True)
        self.assertEqual(model.calls, 14)
        self.assertIs(engine.model_run, model)

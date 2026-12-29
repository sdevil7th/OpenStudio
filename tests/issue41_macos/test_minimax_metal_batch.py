"""Pair-versus-serial CPU checks, using only small random models and no downloads."""

import unittest
from collections import Counter
from contextlib import ExitStack
from importlib.util import find_spec
from types import SimpleNamespace

if __package__:
    from . import minimax_metal_batch as batch
else:
    import minimax_metal_batch as batch


class PairContracts(unittest.TestCase):
    def test_invalid_request(self):
        for seeds in ((3,), (3, 3), (3, 4, 5)):
            with self.assertRaisesRegex(ValueError, "distinct seeds"):
                batch.generate_pair(None, prompt="", lyrics="", duration=5, steps=30, seeds=seeds)

    def test_restores_original_after_failure(self):
        def forward(x):
            return x

        layer = SimpleNamespace(forward=forward)
        with self.assertRaisesRegex(ValueError, "shapes"):
            with batch._paired_layers([layer]) as peer:
                peer.hidden = SimpleNamespace(shape=(2, 3))
                layer.forward(SimpleNamespace(shape=(1, 3)))
        self.assertIs(layer.forward, forward)


def _tiny_pipe():
    import diffusers
    from diffusers.modular_pipelines.minimax_music3.modular_pipeline import (
        MiniMaxMusic3ModularPipeline,
    )
    from transformers import Qwen2Tokenizer, Qwen3Config, Qwen3ForCausalLM

    config = Qwen3Config(
        hidden_size=32,
        num_attention_heads=2,
        num_key_value_heads=1,
        head_dim=16,
        num_hidden_layers=2,
        layer_types=["full_attention"] * 2,
        intermediate_size=48,
        vocab_size=200000,
    )
    config._attn_implementation = "sdpa"
    models = {
        "language_model": Qwen3ForCausalLM(config),
        "rvq_depth_decoder": diffusers.MiniMaxMusic3RVQDepthDecoder(
            hidden_size=32, num_layers=1, num_attention_heads=2, intermediate_size=48
        ),
        "condition_encoder": diffusers.MiniMaxMusic3ConditionEncoder(
            condition_hidden_dim=32, out_dim=16
        ),
        "transformer": diffusers.MiniMaxMusic3Transformer1DModel(
            num_layers=2,
            num_attention_heads=2,
            attention_head_dim=16,
            rotary_dim=16,
            condition_dim=16,
            ff_inner_dim=48,
        ),
        "vocoder": diffusers.MiniMaxMusic3Vocoder(decoder_input_dim=32, decoder_hidden_dim=64),
    }
    for name, model in models.items():
        model.eval().requires_grad_(False)
        if name in ("language_model", "rvq_depth_decoder"):
            for p in model.parameters():
                p.data = p.data.bfloat16()  # Keep rotary buffers in their original precision.
    models["condition_encoder"].register_forward_pre_hook(lambda m, args: (args[0].float(),))
    pipe = MiniMaxMusic3ModularPipeline()
    pipe.register_components(
        tokenizer=Qwen2Tokenizer(vocab={chr(i): i for i in range(128)}),
        scheduler=diffusers.FlowMatchEulerDiscreteScheduler(invert_sigmas=True, num_train_timesteps=1),
        **models,
    )
    return pipe


@unittest.skipUnless(
    all(find_spec(pkg) for pkg in ("torch", "diffusers", "transformers", "psutil")),
    "Requires the pinned generation runtime",
)
class PairAgreement(unittest.TestCase):
    def test_full_tiny_pipeline(self):
        import numpy as np
        import torch

        if __package__:
            from . import minimax_metal as probe
        else:
            import minimax_metal as probe

        self.addCleanup(torch.set_num_threads, torch.get_num_threads())
        torch.set_num_threads(2)
        seeds = (123, 124)
        request = dict(prompt=probe.PROMPT, lyrics=probe.LYRICS)
        with torch.random.fork_rng(devices=[]), torch.inference_mode(), probe.stable_attention():
            torch.manual_seed(41)
            pipe = _tiny_pipe()
            probe.batch_guidance(pipe)
            counts = Counter()
            layers = [*pipe.language_model.model.layers, *pipe.transformer.transformer_blocks]
            with ExitStack() as stack:
                for layer in layers:
                    stack.enter_context(
                        layer.register_forward_pre_hook(lambda m, args: counts.update([m]))
                    )
                actual = batch.generate_pair(pipe, **request, duration=5, steps=30, seeds=seeds)
            self.assertEqual([counts[layer] for layer in layers], [126, 126, 30, 30])
            reference = [
                pipe(
                    **request,
                    audio_duration=5,
                    num_inference_steps=30,
                    generator=torch.Generator("cpu").manual_seed(seed),
                    output="audios",
                )[0]
                for seed in seeds
            ]
            self.assertFalse(np.array_equal(*reference))
            counts.clear()
            hooks = [
                part
                for layer in pipe.language_model.model.layers
                for part in (layer, layer.mlp.gate_proj, layer.mlp.up_proj, layer.mlp.down_proj)
            ]
            with ExitStack() as stack:
                for module in hooks:
                    stack.enter_context(
                        module.register_forward_pre_hook(lambda m, args: counts.update([m]))
                    )
                split = batch.generate_pair(
                    pipe, **request, duration=5, steps=30, seeds=seeds, sections=True
                )
            self.assertEqual([counts[m] for m in hooks], [126] * len(hooks))
            for expected, audio in zip(reference, split, strict=True):
                np.testing.assert_array_equal(audio, expected)
            for expected, audio in zip(reference, actual, strict=True):
                self.assertTrue(np.isfinite(audio).all())
                np.testing.assert_array_equal(audio, expected)


if __name__ == "__main__":
    unittest.main()

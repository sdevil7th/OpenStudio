"""Opt-in MLX checks with synthetic weights. No model files or downloads."""

import os
import unittest
from unittest.mock import patch

ENABLED = os.environ.get("OPENSTUDIO_TEST_MLX_METAL") == "1"
if ENABLED:
    import mlx.core as mx

    if __package__:
        from . import minimax_mlx_qwen as qwen
    else:
        import minimax_mlx_qwen as qwen


@unittest.skipUnless(ENABLED, "Set OPENSTUDIO_TEST_MLX_METAL=1 to run on Apple Silicon")
class MLXDecoderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Retain the four query heads per KV group with a small synthetic layer.
        cls.enterClassContext(patch.multiple(qwen, HEAD_DIM=32, KV_HEADS=2, QUERY_HEADS=8, HIDDEN=256))
        mx.random.seed(41)

        def matrix(rows, cols):
            return (mx.random.normal((rows, cols)) / cols**0.5).astype(mx.bfloat16)

        cls.weights = {
            "input_layernorm.weight": mx.ones((256,), dtype=mx.bfloat16),
            "post_attention_layernorm.weight": mx.ones((256,), dtype=mx.bfloat16),
            "self_attn.q_norm.weight": mx.ones((32,), dtype=mx.bfloat16),
            "self_attn.k_norm.weight": mx.ones((32,), dtype=mx.bfloat16),
            "self_attn.q_proj.weight": matrix(256, 256),
            "self_attn.k_proj.weight": matrix(64, 256),
            "self_attn.v_proj.weight": matrix(64, 256),
            "self_attn.o_proj.weight": matrix(256, 256),
            "mlp.up_proj.weight": matrix(768, 256),
            "mlp.gate_proj.weight": matrix(768, 256),
            "mlp.down_proj.weight": matrix(256, 768),
        }
        cls.x = mx.random.normal((2, 7, 256)).astype(mx.bfloat16)
        _, cls.prefix = qwen.block(cls.x[:, :4], cls.weights)
        mx.eval(*cls.prefix)

    def test_causal_append_and_future_isolation(self):
        full, _ = qwen.block(self.x, self.weights)
        tail = self.x[:, 4:]
        appended, _ = qwen.block(tail, self.weights, self.prefix)
        sequential, _ = qwen.verify_block(tail, self.weights, self.prefix)
        # Batched and one-token matrix kernels can round differently.
        for result in (full[:, 4:], appended):
            delta = result.astype(mx.float32) - sequential.astype(mx.float32)
            self.assertLess(mx.mean(delta * delta).item(), 1e-4)
        altered = mx.concatenate([tail[:, :1], -tail[:, 1:]], axis=1)
        changed, _ = qwen.block(altered, self.weights, self.prefix)
        self.assertTrue(mx.all(appended[:, 0] == changed[:, 0]).item())

    def test_reject_suffix_and_resume(self):
        proposal, cache = qwen.verify_block(self.x[:, 4:], self.weights, self.prefix)
        first, accepted = qwen.block(self.x[:, 4:5], self.weights, self.prefix)
        self.assertTrue(mx.all(first == proposal[:, :1]).item())
        trimmed = qwen.trim_cache(cache, 5)
        replacement = -self.x[:, 5:6]
        expected, original = qwen.block(replacement, self.weights, accepted)
        actual, resumed = qwen.block(replacement, self.weights, trimmed)
        for left, right in zip((expected, *original), (actual, *resumed), strict=True):
            self.assertTrue(mx.all(left == right).item())
        self.assertEqual(self.prefix[0].shape[2], 4)
        self.assertIsNone(qwen.trim_cache(cache, 0))

    def test_invalid_ranges_and_dtype(self):
        for length in (-1, 5):
            with self.assertRaises(ValueError):
                qwen.trim_cache(self.prefix, length)
        with self.assertRaises(ValueError):
            qwen.rotary(qwen.MAX_POSITIONS, 1)
        with self.assertRaises(ValueError):
            qwen.block(self.x.astype(mx.float32), self.weights)


if __name__ == "__main__":
    unittest.main()

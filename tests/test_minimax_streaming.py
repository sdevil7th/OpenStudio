"""Windows MiniMax checkpoint adapter, exercised with tiny original-precision shards."""
import hashlib
import importlib.util
import inspect
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from ai_disk_store import DiskWeightBank, DiskWeightStore


@unittest.skipUnless(all(importlib.util.find_spec(name) for name in ("torch", "safetensors", "psutil")),
                     "requires audio generation runtime")
class StreamingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from safetensors import safe_open
        if "backend" not in inspect.signature(safe_open).parameters:
            raise unittest.SkipTest("requires the generation runtime's safetensors pread backend")

    def setUp(self):
        import torch
        from safetensors.torch import save_file

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.cache = self.folder / "offload"
        self.bank = DiskWeightBank(root=self.cache)
        self.addCleanup(self.bank.close)
        self.model = torch.nn.Sequential(
            torch.nn.Linear(7, 5, device="meta", dtype=torch.bfloat16),
            torch.nn.Linear(5, 3, device="meta", dtype=torch.bfloat16))
        # Save biases and matrices separately so neither shard nor physical
        # tensor order agrees with the module's registration order.
        self.expected = {name: (torch.arange(t.numel()) + i * 50).reshape(t.shape).bfloat16()
                         for i, (name, t) in enumerate(self.model.named_parameters())}
        self.shards = {name: name.split(".")[1] + ".safetensors" for name in self.expected}
        for filename in set(self.shards.values()):
            save_file({n: v for n, v in self.expected.items() if self.shards[n] == filename},
                      self.folder / filename)
        self.index = self.folder / "model.safetensors.index.json"
        self.index.write_text(json.dumps({"weight_map": self.shards}), encoding="utf-8")

    def test_stream_and_stage_every_parameter_without_mutating_source(self):
        import torch
        before = {p.name: p.read_bytes() for p in self.folder.iterdir()}
        reads = []
        original = Path.open

        def observe(path, *args, **kwargs):
            file = original(path, *args, **kwargs)
            if path.suffix == ".safetensors":
                readinto = file.readinto

                def bounded_read(buffer):
                    reads.append(len(buffer))
                    return readinto(buffer)

                file.readinto = bounded_read
            return file

        with patch("ai_disk_store.STREAM_CHUNK_BYTES", 7), patch.object(Path, "open", observe):
            self.bank.add(self.model, stream_from=self.folder)
        self.assertEqual(max(reads), 7)
        self.assertEqual(sum(reads), sum(t.nbytes for t in self.expected.values()))
        self.assertEqual(len(self.bank.offsets), len(self.expected))
        for name, param in self.model.named_parameters():
            self.assertTrue(torch.equal(param, self.expected[name]))
            self.assertEqual(param.dtype, torch.bfloat16)
            self.assertFalse(param.requires_grad)
            self.assertEqual(self.bank.offsets[id(param)][0] % 64, 0)
            staged = torch.empty_like(param)
            self.bank.read_into(param, staged)
            self.assertTrue(torch.equal(staged, self.expected[name]))
        self.bank.move_module(self.model, "cpu")
        self.assertTrue(torch.equal(self.model[1].weight, self.expected["1.weight"]))
        self.bank.close()
        self.assertEqual(list(self.cache.iterdir()), [])
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.folder.iterdir() if p.is_file()})

    def assert_rejected(self, error, pattern):
        with self.assertRaisesRegex(error, pattern):
            self.bank.add(self.model, stream_from=self.folder)
        self.assertFalse(self.bank.stores)
        self.assertFalse(self.bank.offsets)
        self.assertFalse(list(self.cache.glob("worker-*")))
        self.assertTrue(all(p.is_meta for p in self.model.parameters()))

    def test_missing_and_escaping_shards_are_rejected(self):
        for filename in ("../weight.safetensors", "missing.safetensors"):
            self.shards["0.weight"] = filename
            self.index.write_text(json.dumps({"weight_map": self.shards}), encoding="utf-8")
            self.assert_rejected(ValueError, "shards")
        del self.shards["0.weight"]
        self.index.write_text(json.dumps({"weight_map": self.shards}), encoding="utf-8")
        self.assert_rejected(ValueError, "expected parameters")

    def test_wrong_tensor_layout_never_publishes_a_partial_component(self):
        from safetensors.torch import save_file
        for tensor in (self.expected["0.weight"].T.contiguous(), self.expected["0.weight"].float()):
            save_file({"0.weight": tensor, "1.weight": self.expected["1.weight"]},
                      self.folder / "weight.safetensors")
            self.assert_rejected(ValueError, "dtype or shape")

    def test_shard_membership_must_match_index(self):
        self.shards["0.weight"] = "bias.safetensors"
        self.index.write_text(json.dumps({"weight_map": self.shards}), encoding="utf-8")
        self.assert_rejected(ValueError, "disagree")

    def test_io_failure_and_quota_do_not_leave_an_owned_cache(self):
        with patch("ai_disk_store._stream_bf16_weights", side_effect=OSError("interrupted")):
            self.assert_rejected(OSError, "interrupted")
        with self.assertRaisesRegex(RuntimeError, "quota"):
            DiskWeightStore([self.model], root=self.cache, quota_bytes=1, stream_from=self.folder)
        self.assertFalse(list(self.cache.iterdir()))

    def test_tied_parameters_require_a_separate_adapter(self):
        self.model[1].bias = self.model[0].bias
        self.assert_rejected(ValueError, "tied parameters")

    def test_truncated_shard_leaves_no_mapping(self):
        from safetensors import SafetensorError
        shard = self.folder / "weight.safetensors"
        shard.write_bytes(shard.read_bytes()[:-1])
        self.assert_rejected(SafetensorError, ".")

    @unittest.skipUnless(all(importlib.util.find_spec(name) for name in ("accelerate", "transformers")),
                         "requires Transformers and Accelerate")
    def test_streamed_qwen_preserves_rotary_buffers_and_logits(self):
        import torch
        from safetensors.torch import save_file
        from transformers import AutoModelForCausalLM, Qwen3Config
        from diffusers_audio_pipeline import _stream_minimax_language_model

        config = Qwen3Config(vocab_size=64, hidden_size=32, intermediate_size=64,
                             head_dim=8, num_attention_heads=4, num_key_value_heads=2,
                             num_hidden_layers=2, tie_word_embeddings=False)
        reference = AutoModelForCausalLM.from_config(config, dtype=torch.bfloat16).eval()
        root = self.folder / "language_model"
        config.save_pretrained(root)
        digest = hashlib.sha256((root / "config.json").read_bytes()).hexdigest()
        save_file(reference.state_dict(), root / "original.safetensors")
        (root / self.index.name).write_text(json.dumps({
            "weight_map": dict.fromkeys(reference.state_dict(), "original.safetensors")
        }), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Unsupported MiniMax"):
            _stream_minimax_language_model(root, self.bank)
        with patch("diffusers_audio_pipeline._MINIMAX_LM_CONFIG", digest):
            loaded = _stream_minimax_language_model(root, self.bank)
        self.assertFalse(loaded.training)
        self.assertTrue(all(t.device.type == "cpu" for t in loaded.buffers()))
        ids = torch.tensor([[1, 5, 2, 7]])
        with torch.inference_mode():
            expected = reference(ids, use_cache=False).logits
            for _ in range(2):
                actual = loaded(ids, use_cache=False).logits
                torch.testing.assert_close(actual, expected, atol=0, rtol=0)

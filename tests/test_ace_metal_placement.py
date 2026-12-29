"""Exercise ACE's real file reader and hook lifetime using CPU copies for Metal."""
from contextlib import ExitStack
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_group_offload import AceMetalPlacement


@unittest.skipUnless(importlib.util.find_spec("torch"), "requires Torch")
class AceMetalPlacementTests(unittest.TestCase):
    def setUp(self):
        import torch
        self.torch = torch
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        nn = torch.nn

        class Text(nn.Module):
            def __init__(self):
                super().__init__()
                self.embedding = nn.Embedding(4, 2)

            def forward(self, x):
                return self.embedding(x)

            def get_input_embeddings(self):
                return self.embedding

        class Transformer(nn.Module):
            def __init__(self):
                super().__init__()
                self.projection = nn.Linear(2, 2)
                self.layers = nn.ModuleList(nn.Linear(2, 2) for _ in range(3))
                self.register_buffer("offset", torch.ones(2))

            def forward(self, x):
                for layer in self.layers:
                    x = layer(x)
                return self.projection(x) + self.offset

        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(15)
            self.pipe = nn.Module()
            self.pipe.text_encoder = Text()
            self.pipe.condition_encoder = nn.Linear(2, 2)
            self.pipe.transformer = Transformer()
            self.pipe.vae = nn.Module()
            self.pipe.vae.encoder = nn.Linear(2, 2)
            self.pipe.vae.decoder = nn.Linear(2, 2)
            self.pipe.eval().requires_grad_(False).bfloat16()
        self.original = {k: (tensor, tensor.data_ptr()) for k, tensor in self.tensors().items()}
        for name, component in self.pipe.named_children():
            folder = self.root / name
            folder.mkdir()
            items = list(component.named_parameters())
            # Split one block's weight and bias across shards.
            self.write_shard(folder / "a.safetensors", items[::2])
            if len(items) > 1:
                self.write_shard(folder / "b.safetensors", items[1::2])
        self.owner = AceMetalPlacement(self.pipe, self.root, resident_layers=1)
        self.tokens = torch.tensor([0, 2])
        self.x = torch.ones((2, 2), dtype=torch.bfloat16)

        real_to = torch.Tensor.to

        def copy_to(tensor, *args, **kwargs):
            if str(args[0] if args else kwargs.get("device")) in ("mps", "mps:0"):
                return tensor.detach().clone()
            return real_to(tensor, *args, **kwargs)

        stack.enter_context(patch.object(torch.Tensor, "to", copy_to))
        self.sync = stack.enter_context(patch.object(torch.mps, "synchronize"))
        stack.enter_context(patch.object(torch.mps, "empty_cache"))
        self.no_cache = Mock()
        fcntl = SimpleNamespace(fcntl=self.no_cache, F_NOCACHE=48)
        stack.enter_context(patch.dict(sys.modules, fcntl=fcntl))

    def write_shard(self, path, items, changes=None):
        payload = bytearray()
        header = {}
        for name, tensor in items:
            start = len(payload)
            payload.extend(tensor.view(self.torch.uint8).flatten().tolist())
            header[name] = {"shape": list(tensor.shape), "dtype": "BF16",
                            "data_offsets": [start, len(payload)]}
        if changes:
            header[items[0][0]].update(changes)
        data = json.dumps(header).encode()
        path.write_bytes(len(data).to_bytes(8, "little") + data + payload)

    def tensors(self):
        return dict([*self.pipe.named_parameters(), *self.pipe.named_buffers()])

    def assert_active(self, *prefixes):
        for name, tensor in self.tensors().items():
            original, pointer = self.original[name]
            self.assertIs(tensor, original, name)
            self.assertEqual(tensor.data_ptr() != pointer, name.startswith(prefixes), name)

    def assert_restored(self):
        self.assert_active()
        for module in self.pipe.modules():
            self.assertFalse(module._forward_hooks or module._forward_pre_hooks)
        self.assertTrue(all(call.args[0].closed for call in self.no_cache.call_args_list))

    def test_direct_components_and_bounded_blocks_restore_across_requests(self):
        p = self.pipe
        expected = p.vae.decoder(p.transformer(p.condition_encoder(p.vae.encoder(p.text_encoder(self.tokens)))))
        # Only the checkpoint contains the original values. Direct reads from
        # the CPU tensors would silently defeat the bounded file reader.
        for tensor in p.parameters():
            tensor.fill_(float("nan"))
        for _ in range(2):
            with self.owner.lease(), self.torch.inference_mode():
                self.assert_active("text_encoder.")
                x = p.text_encoder.get_input_embeddings()(self.tokens)
                x = p.vae.encoder(x)
                self.assert_active("vae.")
                x = p.condition_encoder(x)
                self.assert_active("condition_encoder.")
                # Cover mode can request a second text and condition pass.
                p.text_encoder(self.tokens)
                self.assert_active("text_encoder.")
                p.condition_encoder(x)
                self.assert_active("condition_encoder.")
                retained = ("transformer.projection.", "transformer.offset", "transformer.layers.0.")
                with ExitStack() as stack:
                    for i, layer in enumerate(p.transformer.layers):
                        stack.enter_context(layer.register_forward_pre_hook(
                            lambda _m, _args, i=i: self.assert_active(*retained, f"transformer.layers.{i}.")))
                    x = p.transformer(x)
                self.assert_active(*retained)
                result = p.vae.decoder(x)
                self.assert_active("vae.")
                self.torch.testing.assert_close(result, expected, atol=0, rtol=0)
            self.assertTrue(self.no_cache.called)
            self.assert_restored()
            self.assertTrue(all(tensor.isnan().all() for tensor in p.parameters()))

    def test_exception_restores_blocks_buffers_hooks_and_files_before_retry(self):
        def interrupt(_module, _args):
            raise RuntimeError("interrupted layer")

        with self.assertRaisesRegex(RuntimeError, "interrupted layer"), self.owner.lease():
            with self.pipe.transformer.layers[1].register_forward_pre_hook(interrupt):
                self.pipe.transformer(self.x)
        self.assert_restored()
        with self.owner.lease():
            self.pipe.transformer(self.x)
        self.assert_restored()
        with self.assertRaisesRegex(RuntimeError, "sync failed"), self.owner.lease():
            self.sync.side_effect = RuntimeError("sync failed")
        self.assert_restored()

    def test_short_read_after_indexing_unwinds_partial_layer_installation(self):
        # The layer weights and biases live in separate files. Truncate the
        # last bias after indexing, while earlier layers can still run.
        path = self.root / "transformer/b.safetensors"
        with self.assertRaises(OSError), self.owner.lease():
            with path.open("r+b") as file:
                file.truncate(path.stat().st_size - 1)
            self.pipe.transformer(self.x)
        self.assert_restored()

    def test_lifetime_prevents_reentry_and_use_after_retirement(self):
        with self.owner.lease():
            with self.assertRaises(RuntimeError):
                self.owner.close()
            with self.assertRaises(RuntimeError), self.owner.lease():
                pass
        self.owner.close()
        with self.assertRaises(RuntimeError), self.owner.lease():
            pass
        self.assert_restored()

    def test_rejects_corrupt_or_ambiguous_layers_before_any_transfer(self):
        directory = self.root / "transformer"
        path = directory / "a.safetensors"
        items = list(self.pipe.transformer.named_parameters())[::2]
        for changes in ({"dtype": "F16"}, {"shape": [4]}, {"data_offsets": [-1, 7]},
                        {"data_offsets": [1024, 1032]}, {"data_offsets": [0, 6]}):
            with self.subTest(changes=changes):
                self.write_shard(path, items, changes)
                with self.assertRaises((ValueError, OSError)), self.owner.lease():
                    pass
                self.assert_restored()
        path.write_bytes((17 * 1024**2).to_bytes(8, "little"))
        with self.assertRaises(ValueError), self.owner.lease():
            pass
        path.unlink()
        with self.assertRaises(ValueError), self.owner.lease():
            pass
        self.write_shard(path, items)
        self.write_shard(directory / "duplicate.safetensors", items)
        with self.assertRaises(ValueError), self.owner.lease():
            pass
        self.assert_restored()


if __name__ == "__main__":
    unittest.main()

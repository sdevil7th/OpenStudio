import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_model_variants import COMPONENTS, MARKER, requested_variant, validate_variant, variant_root


class ModelVariantTests(unittest.TestCase):
    def test_prepared_transformer_preserves_runtime_values_without_modifying_source(self):
        import torch
        import ai_model_variants as variants
        from safetensors.torch import save_file
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            target = root / "prepared"
            (root / "config.json").write_text("{}")
            weights = {"a": torch.randn(48, 4), "b": torch.randn(8)}
            shard = "model.safetensors"
            save_file(weights, root / shard)
            before = (root / shard).read_bytes()
            index = variants._DIT_INDEX
            (root / index).write_text(json.dumps({"weight_map": dict.fromkeys(weights, shard)}))
            with patch.object(variants, "_reviewed_transformer", return_value=True):
                variants._prepare_transformer(root, target)
            self.assertEqual((root / shard).read_bytes(), before)
            store = variants.MappedCheckpoint()
            try:
                state = variants._mapped_shards(target, index, store)
                for key, value in weights.items():
                    self.assertTrue(torch.equal(value.bfloat16(), state[key]))
                    self.assertIn(state[key].data_ptr(), store.locations)
                self.assertEqual(json.loads((target / index).read_text())["metadata"]["total_size"],
                                 sum(t.numel()*2 for t in weights.values()))
                del state
                (target / index).write_text(json.dumps({"weight_map": {"unrelated": shard}}))
                with self.assertRaisesRegex(ValueError, "tensor names"):
                    variants._mapped_shards(target, index, store)
            finally:
                store.close()
            self.assertFalse(store.locations)

    def test_direct_original_preserves_decoder_frequencies_and_reads_exact_parameter_bytes(self):
        import ai_model_variants as variants
        import torch
        from types import SimpleNamespace
        from safetensors.torch import save_file

        class Decoder(torch.nn.Module):
            @staticmethod
            def load_config(*args, **kwargs):
                return {}

            @classmethod
            def from_config(cls, config):
                decoder = cls()
                decoder.weight = torch.nn.Parameter(torch.empty(2))
                decoder.register_buffer("inv_freq", torch.tensor([0.00123]), persistent=False)
                return decoder

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder = root / "vae"
            folder.mkdir()
            weight = torch.tensor([0.5, -0.75], dtype=torch.bfloat16)
            save_file({"weight": weight}, folder / "model.safetensors")
            with patch.dict(sys.modules, {"diffusers": SimpleNamespace(Decoder=Decoder)}), \
                    patch.object(variants, "_DIRECT_AUDIO", {"test": {"vae": ("Decoder", "", None)}}), \
                    patch.object(variants, "direct_audio_available", return_value=True):
                modules, store = variants.direct_audio_components(root, "test")
            try:
                decoder = modules["vae"]
                self.assertEqual(decoder.inv_freq.dtype, torch.float32)
                self.assertTrue(torch.equal(decoder.inv_freq, torch.tensor([0.00123])))
                staged = torch.empty_like(weight)
                store.read_into(decoder.weight, staged)
                self.assertTrue(torch.equal(staged, weight))
                self.assertEqual(store.bytes, 0)
                with self.assertRaises(ValueError):
                    store.read_into(decoder.weight, staged.float())
            finally:
                store.close()
            del modules, decoder

    def test_original_cache_is_optional_excluded_from_estimates_and_stale_after_source_change(self):
        import ai_model_variants as variants
        from ai_execution_policy import model_storage_identity, checkpoint_storage_bytes
        from safetensors.torch import save_file
        import torch
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "transformer"
            source.mkdir()
            (source / "config.json").write_text("{}")
            save_file({"a": torch.randn(10)}, source / "one.safetensors")
            (source / variants._DIT_INDEX).write_text(json.dumps({"weight_map": {"a": "one.safetensors"}}))
            identity = model_storage_identity(root)
            with patch.object(variants, "_reviewed_transformer", return_value=True), \
                    patch("shutil.disk_usage") as usage:
                usage.return_value.free = 1
                self.assertFalse(variants.prepare_minimax_original(root))
                usage.return_value.free = 10 * 1024**3
                self.assertTrue(variants.prepare_minimax_original(root))
                self.assertFalse(variants.prepare_minimax_original(root))
            self.assertIsNotNone(variants.prepared_minimax_transformer(root))
            self.assertEqual(identity, model_storage_identity(root))
            self.assertEqual(checkpoint_storage_bytes(root, 2), 20)
            (source / "config.json").write_text('{"changed":true}')
            self.assertIsNone(variants.prepared_minimax_transformer(root))

    def test_overlapped_upload_reuses_both_slots_and_rejects_truncation(self):
        import io
        import torch
        from ai_model_variants import _UploadQueue
        if not torch.cuda.is_available() or torch.version.hip:
            self.skipTest("requires CUDA")
        queue = _UploadQueue("cuda:0", chunk_bytes=1024)
        data = torch.arange(3501, dtype=torch.int16)
        target = torch.empty_like(data, device="cuda:0")
        file = io.BytesIO(b"header" + data.numpy().tobytes())
        try:
            queue.upload(file, 6, target)
            self.assertTrue(torch.equal(target.cpu(), data))
            with self.assertRaisesRegex(OSError, "truncated"):
                queue.upload(file, 7, target)
        finally:
            queue.finish()

    def test_unknown_selection_never_falls_back(self):
        self.assertEqual(requested_variant({}), "original")
        self.assertEqual(requested_variant({"modelVariant": "int8"}), "int8")
        with self.assertRaises(ValueError):
            requested_variant({"modelVariant": "nf4"})

    def test_variant_path_cannot_escape_managed_models(self):
        with self.assertRaises(ValueError):
            variant_root("../../foreign")

    def test_saved_quantization_contract_and_wrong_model(self):
        for model in ("ace-step-v15-xl-turbo", "stable-audio-3-medium", "minimax-music-3"):
            with tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                with self.assertRaises(ValueError):
                    validate_variant(root, model)
                component = "language_model" if model == "minimax-music-3" else "transformer"
                (root / component).mkdir()
                record = {"schemaVersion": 1, "modelId": model, "variant": "int8", "component": component}
                (root / MARKER).write_text(json.dumps(record))
                config = root / component / "config.json"
                config.write_text(json.dumps({"quantization_config": {"quant_method": "bitsandbytes", "load_in_8bit": True}}))
                with self.assertRaises(ValueError):
                    validate_variant(root, model)
                (root / component / "model.safetensors").write_bytes(b"fixture")
                for name in COMPONENTS[model]:
                    (root / name).mkdir(exist_ok=True)
                    if name != component:
                        (root / name / "config.json").write_text("{}")
                        (root / name / "model.safetensors").write_bytes(b"fixture")
                for name in ("tokenizer/tokenizer_config.json", "scheduler/scheduler_config.json",
                             "modular_model_index.json" if model == "minimax-music-3" else "model_index.json"):
                    path = root / name
                    path.parent.mkdir(exist_ok=True)
                    path.write_text("{}")
                self.assertEqual(validate_variant(root, model), record)
                wrong = {**record, "modelId": "other-model"}
                (root / MARKER).write_text(json.dumps(wrong))
                with self.assertRaises(ValueError):
                    validate_variant(root, model)
                (root / MARKER).write_text(json.dumps(record))
                config.write_text("{}")
                with self.assertRaises(ValueError):
                    validate_variant(root, model)

    def test_installer_reuses_original_without_download(self):
        from prepare_diffusers_audio import prepare_variant
        with patch("ai_model_variants.prepare_int8") as convert, patch("prepare_diffusers_audio.download") as download:
            source, dest, cache = Path("source"), Path("dest"), Path("cache")
            prepare_variant("minimax-music-3", dest, cache, source=source)
            convert.assert_called_once_with(source, dest, "minimax-music-3")
            download.assert_not_called()


if __name__ == "__main__":
    unittest.main()

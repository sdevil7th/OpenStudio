import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location("voice_design", Path(__file__).with_name("voice_design.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class VoiceDesignProtocolTests(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec("torch") and importlib.util.find_spec("safetensors"),
                         "Run with the pinned speech environment")
    def test_design_weights_keep_float32_values_and_read_largest_first(self):
        import tempfile
        import torch
        from safetensors import safe_open
        from safetensors.torch import save_file

        tensors = {"a": torch.tensor([-0.0, 0.8125], dtype=torch.bfloat16),
                   "b": torch.arange(-32, 32, dtype=torch.bfloat16).view(8, 8)}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "model.safetensors"
            save_file(tensors, str(path))
            # Exercise conversion on older developer runtimes too. The pinned
            # worker separately selects safetensors 0.8's pread backend.
            with safe_open(path, framework="pt", device="cpu") as stream:
                actual = worker._design_weights(stream, torch)
            self.assertEqual(list(actual), ["b", "a"])
            for name, value in actual.items():
                self.assertEqual(value.device.type, "cpu")
                self.assertEqual(value.dtype, torch.float32)
                self.assertTrue(torch.equal(value.view(torch.int32), tensors[name].float().view(torch.int32)))

    def test_design_weights_reject_non_bf16_before_loading_payloads(self):
        stream = Mock()
        stream.keys.return_value = ["weight"]
        stream.get_slice.return_value.get_shape.return_value = [4, 2]
        stream.get_slice.return_value.get_dtype.return_value = "F32"
        with self.assertRaises(worker.ProtocolError):
            worker._design_weights(stream, Mock())
        stream.get_tensor.assert_not_called()

    def test_manifest_pins_data_only_to_one_revision(self):
        manifest = worker.manifest()
        self.assertEqual(manifest["revision"], "5ecdb67327fd37bb2e042aab12ff7391903235d3")
        self.assertEqual(len(manifest["files"]), 11)
        self.assertEqual(sum(f["size"] for f in manifest["files"]), 4520159099)
        for item in manifest["files"]:
            self.assertIn("/resolve/"+manifest["revision"]+"/", item["url"])
            self.assertEqual(len(item["sha256"]), 64)
            self.assertFalse(item["path"].endswith(".py"))

    def test_controls_require_a_supported_explicit_language_and_fixed_seed(self):
        request = {"description": "An original warm, clear voice.", "text": "This is a short sample.", "language": "English", "seed": 42}
        for language in worker.common.LANGUAGES:
            self.assertEqual(worker.controls({**request, "language": language}), (request["description"], request["text"], language))
        for patch in [{"description": ""}, {"description": "x"*601}, {"description": " padded "}, {"text": "x"*161}, {"text": "\x00private"}, {"language": "Auto"}, {"language": "Hindi"}, {"seed": True}, {"seed": 1}]:
            with self.assertRaises(worker.ProtocolError):
                worker.controls({**request, **patch})

    def test_runtime_requires_existing_locked_environment_without_installing_packages(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileNotFoundError):
                worker.runtime(Path(directory))


if __name__ == "__main__":
    unittest.main()

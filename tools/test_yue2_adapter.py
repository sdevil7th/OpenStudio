"""YuE2 contract checks. No downloads or song generation."""
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

if __package__:
    from . import yue2_adapter as adapter
else:
    import yue2_adapter as adapter


class YuE2AdapterTests(unittest.TestCase):
    def test_cpu_decoder_is_scoped_to_linux_rocm_72_gfx1151(self):
        props = SimpleNamespace(gcnArchName="gfx1151:sramecc-:xnack-")
        api = SimpleNamespace(current_device=lambda: 1, get_device_properties=lambda i: [None, props][i])
        torch = SimpleNamespace(version=SimpleNamespace(hip="7.2.26015"), cuda=api)
        with patch.object(adapter.sys, "platform", "linux"):
            for version in ("7.2", "7.2.26015"):
                with self.subTest(version=version):
                    torch.version.hip = version
                    self.assertEqual(adapter._decoder_backend(torch, "rocm"), "cpu")
            for backend in ("cpu", "cuda", "mps"):
                self.assertEqual(adapter._decoder_backend(torch, backend), backend)
            for version in ("7.1.0", "7.20", None):
                with self.subTest(version=version):
                    torch.version.hip = version
                    self.assertEqual(adapter._decoder_backend(torch, "rocm"), "rocm")
            torch.version.hip = "7.2.0"
            props.gcnArchName = "gfx1100"
            self.assertEqual(adapter._decoder_backend(torch, "rocm"), "rocm")
            del props.gcnArchName
            self.assertEqual(adapter._decoder_backend(torch, "rocm"), "rocm")
        props.gcnArchName = "gfx1151"
        with patch.object(adapter.sys, "platform", "win32"):
            self.assertEqual(adapter._decoder_backend(torch, "rocm"), "rocm")

    def test_pipeline_releases_gpu_before_cpu_decode_and_keeps_the_same_latents(self):
        for decoder in ("rocm", "cpu"):
            with self.subTest(decoder=decoder):
                events = []
                latents, audio = object(), object()
                def pipeline(model_dir, vae_dir, **opts):
                    self.assertEqual((model_dir, vae_dir), (Path("YuE2-3B"), Path("YuE2-Vae")))
                    self.assertTrue(opts["verify_hashes"])
                    self.assertEqual(opts["vae_core_frames"], 512)
                    device = opts["device"]
                    events.append(("open", device))
                    obj = MagicMock()
                    obj.__enter__.return_value = obj
                    obj.__exit__.side_effect = lambda *_: events.append(("close", device))
                    obj.plan.return_value = SimpleNamespace(truncated=False)
                    obj.generate_semantic.return_value = SimpleNamespace(truncated=True)
                    obj.synthesize.side_effect = lambda _: events.append(("synthesize", device)) or latents
                    def decode(got):
                        self.assertIs(got, latents)
                        events.append(("decode", device))
                        return audio
                    obj.decode.side_effect = decode
                    return obj
                result = adapter._generate(pipeline, Path("."), "cuda", "rocm", decoder,
                                           {"abc": None}, 9000, lambda phase: None)
                self.assertEqual(result, (audio, False, True))
                expected = [("open", "cuda"), ("synthesize", "cuda")]
                if decoder == "cpu":
                    expected += [("close", "cuda"), ("open", "cpu")]
                target = "cpu" if decoder == "cpu" else "cuda"
                self.assertEqual(events, expected + [("decode", target), ("close", target)])

    def test_progress_counts_real_callbacks_without_publishing_the_tokens(self):
        messages = []
        on_token = adapter._token_progress(messages.append, "Planning the score")
        with patch.object(adapter.time, "monotonic", side_effect=[100, 100.02, 101.3]):
            for token in [841, 932, 2003]:
                on_token("abc", token)
        self.assertEqual(messages, ["Planning the score · 1 token", "Planning the score · 3 tokens"])

    def test_only_immutable_runtime_and_model_assets(self):
        weights = []
        for name, (url, digest, size) in adapter.ASSETS.items():
            self.assertRegex(digest, r"^[a-f0-9]{64}$")
            self.assertGreater(size, 0)
            if name == adapter.WHEEL:
                self.assertIn("YuE/releases/download/yue2-v0.1.6/", url)
                continue
            self.assertRegex(url, r"^https://huggingface.co/m-a-p/YuE2-(3B|Vae)/resolve/[a-f0-9]{40}/")
            self.assertNotIn("assets/", name)
            self.assertFalse(name.endswith((".py", ".bin", ".pt")))
            if name.endswith(".safetensors"):
                weights.append(size)
        self.assertCountEqual(weights, [7261441640, 530512720])

    def test_seed_and_score_stay_with_the_lyrics(self):
        request = {"style": "acoustic", "lyrics": "[Verse]\n", "abc": "X:1\n", "seed": 0}
        fields, cap = adapter._request(request)
        self.assertEqual(fields, {**request, "cot": "full"})
        self.assertEqual(cap, 9000)
        fields, cap = adapter._request({"prompt": "acoustic", "abc": "", "plan": "off", "maxTokens": 200})
        self.assertIsNone(fields["abc"])
        self.assertEqual(cap, 200)
        self.assertGreaterEqual(fields["seed"], 0)
        for overrides in ({"seed": True}, {"seed": -3}, {"plan": "off"}, {"lyrics": 3}, {"maxTokens": 0}):
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                adapter._request({**request, **overrides})

    def test_device_uses_pytorch_api_for_rocm_and_never_substitutes_explicit_requests(self):
        api = SimpleNamespace(is_available=lambda: True, is_bf16_supported=lambda: True,
                              mem_get_info=lambda: (12 * 1024**3, 16 * 1024**3))
        metal = SimpleNamespace(is_available=lambda: True, is_macos_or_newer=lambda *_: True)
        torch = SimpleNamespace(cuda=api, version=SimpleNamespace(hip="7.2"), backends=SimpleNamespace(mps=metal))
        self.assertEqual(adapter._device(torch, "rocm"), ("cuda", "rocm"))
        with self.assertRaises(ValueError):
            adapter._device(torch, "cuda")
        torch.version.hip = None
        self.assertEqual(adapter._device(torch, "auto"), ("cuda", "cuda"))
        metal.is_available = lambda: False
        for free, total in [(8, 8), (7, 24), (10, 10)]:
            api.mem_get_info = lambda: (free * 1024**3, total * 1024**3)
            self.assertEqual(adapter._device(torch, "auto"), ("cpu", "cpu"))
        api.is_available = lambda: False
        metal.is_available = lambda: True
        with patch.object(adapter, "_has_metal_room", return_value=True):
            self.assertEqual(adapter._device(torch, "auto"), ("mps", "mps"))
        with patch.object(adapter, "_has_metal_room", return_value=False):
            self.assertEqual(adapter._device(torch, "auto"), ("cpu", "cpu"))
            self.assertEqual(adapter._device(torch, "mps"), ("mps", "mps"))
        metal.is_available = lambda: False
        self.assertEqual(adapter._device(torch, "auto"), ("cpu", "cpu"))
        with self.assertRaises(ValueError):
            adapter._device(torch, "mps")

    def test_missing_or_tampered_wheel_fails_before_import(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / "render.wav"
            with self.assertRaisesRegex(ValueError, "Missing"):
                adapter.render(root, {"style": "acoustic"}, out)
            (root / adapter.WHEEL).write_bytes(bytes(adapter.ASSETS[adapter.WHEEL][2]))
            with self.assertRaisesRegex(ValueError, "verification failed"):
                adapter.render(root, {"style": "acoustic"}, out)
            self.assertFalse(out.exists())
            out.write_bytes(b"existing")
            with self.assertRaisesRegex(ValueError, "new WAV"):
                adapter.render(root, {"style": "acoustic"}, out)
            self.assertEqual(out.read_bytes(), b"existing")


if __name__ == "__main__":
    unittest.main()

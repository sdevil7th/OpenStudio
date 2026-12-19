import sys
import json
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_execution_policy import GIB, stable_mps_requirement
from ai_generation_preflight import memory_row, assess_memory, request_duration, preflight


class HardwarePreflightTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.mps = SimpleNamespace(is_available=lambda: True, is_macos_or_newer=lambda *_: True)
        self.torch = SimpleNamespace(backends=SimpleNamespace(mps=self.mps),
                                     mps=SimpleNamespace(recommended_max_memory=lambda: 12 * GIB),
                                     set_num_threads=lambda _: None)

    def checkpoint(self, name, elements, dtype="BF16"):
        folder = self.root / name
        folder.mkdir(exist_ok=True)
        header = json.dumps({"weight": {"dtype": dtype, "shape": [elements]}}).encode()
        (folder / "weights.safetensors").write_bytes(len(header).to_bytes(8, "little") + header)

    def metal_report(self, model, available):
        workflows = {"ace-step-v15-xl-turbo": "text-to-music", "minimax-music-3": "lyrics-style"}
        request = {"workflow": workflows.get(model, "text-to-audio"),
                   "params": {"modelVariant": "original", "duration": 5}}
        with patch.dict(sys.modules, torch=self.torch), patch("ai_execution_policy.host_available", return_value=available):
            return preflight(model, self.root, request)

    def test_direct_offload_warning_can_only_preload_with_known_sufficient_memory(self):
        model = "ace-step-v15-xl-turbo"
        self.checkpoint("transformer", 2 * GIB)
        self.checkpoint("text_encoder", GIB // 2)
        request = {"workflow": "text-to-music", "params": {"modelVariant": "original", "duration": 10}}
        cuda = SimpleNamespace(is_bf16_supported=lambda: True)
        device = SimpleNamespace(family="cuda", device="cuda:0", name="GPU", unified_memory=False)
        with patch.dict(sys.modules, torch=SimpleNamespace(cuda=cuda)), \
                patch("ai_execution_policy.select_device", return_value=device), \
                patch("ai_execution_policy.activate_device"), \
                patch("ai_execution_policy.device_budget", return_value=7 * GIB), \
                patch("ai_execution_policy.host_available") as available, \
                patch("ai_generation_preflight.resolve_root", return_value=self.root), \
                patch("ai_model_variants.direct_audio_available", return_value=True):
            for memory in (None, 6 * GIB, 12 * GIB):
                available.return_value = memory
                report = preflight(model, self.root, request)
                self.assertEqual(report["status"], "warning")
                self.assertEqual(report.get("directOriginal", False), memory == 12 * GIB)
                self.assertEqual(report.get("preloadWithOffload", False), memory == 12 * GIB)

    def test_ace_metal_reports_staged_budget_and_blocks_unavailable_or_insufficient_memory(self):
        model = "ace-step-v15-xl-turbo"
        self.checkpoint("transformer", 5 * GIB)
        with patch("ai_generation_preflight.resolve_root", return_value=self.root), \
                patch("ai_generation_preflight.ace_mps_requirement", return_value=4 * GIB) as plan:
            report = self.metal_report(model, 20 * GIB)
            plan.assert_called_once_with(self.torch, self.root, 10)
            self.assertEqual((report["precision"], report["placement"]), ("BF16", "group-offload"))
            self.assertEqual(report["memory"], [memory_row("Unified system memory", 12 * GIB, 4 * GIB)])
            self.assertEqual(report["status"], "warning")
            self.assertTrue(any("streams" in note for note in report["notes"]))
            self.assertEqual(self.metal_report(model, 4 * GIB - 1)["status"], "blocked")
            self.assertEqual(self.metal_report(model, None)["status"], "blocked")
            plan.return_value = None
            fallback = self.metal_report(model, 10 * GIB)
            self.assertEqual((fallback["precision"], fallback["placement"]), ("FP32", "resident"))
            self.assertEqual(fallback["memory"][0]["requiredBytes"], 23 * GIB)
            self.assertEqual(fallback["status"], "blocked")

    def test_stable_audio_metal_uses_original_bf16_and_one_unified_budget(self):
        (self.root / "model_index.json").write_text("{}")
        for component in ("transformer", "text_encoder", "duration_embedder", "vae"):
            self.checkpoint(component, GIB)
        report = self.metal_report("stable-audio-3-medium", 20 * GIB)
        self.assertEqual(report["precision"], "BF16")
        self.assertEqual(report["placement"], "resident")
        self.assertEqual(self.metal_report("stable-audio-3-medium", 11 * GIB)["placement"], "model-offload")
        self.assertEqual(report["memory"], [memory_row("Unified system memory", 12 * GIB, 11 * GIB)])
        self.assertEqual(stable_mps_requirement(self.torch, self.root, 90), 12 * GIB)
        self.assertEqual(self.metal_report("stable-audio-3-medium", 10 * GIB)["memory"][0]["shortfallBytes"], GIB)
        self.mps.is_macos_or_newer = lambda *_: False
        self.assertIsNone(stable_mps_requirement(self.torch, self.root, 5))
        self.mps.is_macos_or_newer = lambda *_: True
        self.checkpoint("vae", GIB, "F32")
        self.assertIsNone(stable_mps_requirement(self.torch, self.root, 5))
        self.assertEqual(self.metal_report("stable-audio-3-medium", 20 * GIB)["precision"], "FP32")

    def test_minimax_metal_reports_a_resident_shortfall_before_loading_weights(self):
        (self.root / "modular_model_index.json").write_text("{}")
        self.checkpoint("language_model", 10 * GIB)
        report = self.metal_report("minimax-music-3", 8 * GIB)
        self.assertEqual(report["status"], "blocked")
        self.assertEqual(report["memory"][0]["requiredBytes"], 43 * GIB)
        self.assertEqual(report["placement"], "resident")
        self.assertEqual(report["precision"], "FP32")
        self.assertEqual(self.metal_report("minimax-music-3", 50 * GIB)["status"], "ready")
        self.assertEqual(self.metal_report("minimax-music-3", None)["status"], "blocked")

    def test_small_real_shortfall_is_not_rounded_away(self):
        row = memory_row("GPU", int(13.640 * 1024**3), int(13.675 * 1024**3))
        self.assertGreater(row["shortfallBytes"], 0)
        self.assertEqual(assess_memory([row], strict=True), "blocked")
        self.assertEqual(assess_memory([row]), "warning")

    def test_unknown_memory_cannot_claim_fit(self):
        self.assertEqual(assess_memory([memory_row("GPU", None, 100)]), "warning")

    def test_source_continuation_includes_context(self):
        self.assertEqual(request_duration("stable-audio-3-medium", "continue-clip",
            {"duration": 30, "source": {"clipDuration": 100, "extensionDuration": 20}}), 120)
        self.assertEqual(request_duration("stable-audio-3-medium", "continue-clip",
            {"duration": 5, "extension_duration": 60, "source": {"clipDuration": 260, "extensionDuration": 10}}), 320)

    def test_model_limits_and_invalid_duration(self):
        self.assertEqual(request_duration("ace-step-v15-xl-turbo", "text-to-music", {"duration": 195}), 195)
        with self.assertRaises(ValueError):
            request_duration("minimax-music-3", "lyrics-style", {"duration": float("nan")})


if __name__ == "__main__":
    unittest.main()

import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


REPO_ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = REPO_ROOT / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import install_ai_tools as installer  # noqa: E402


def hardware(system_ram_mb: int, *, gpu_backend: str = "none", gpu_memory_mb: int = 0) -> dict:
    return {
        "systemRamMb": system_ram_mb,
        "gpuBackend": gpu_backend,
        "gpuMemoryMb": gpu_memory_mb,
        "audioGenerationGpuSupported": gpu_backend in {"cuda", "rocm"},
    }


class InstallAiToolsFeatureGatingTests(unittest.TestCase):
    def test_linux_dev_venv_uses_platform_torch_wheels_before_resolving_audio_separator(self):
        for backend, arch, option, source in (
            ("rocm", "gfx1151", "--find-links", "https://repo.radeon.com/rocm/manylinux/rocm-rel-7.2/"),
            ("rocm", "gfx1100", "--index-url", "https://download.pytorch.org/whl/rocm6.2"),
            ("cpu", "", "--index-url", "https://download.pytorch.org/whl/cpu"),
            ("cuda", "", "--index-url", "https://download.pytorch.org/whl/cu128"),
        ):
            with (
                self.subTest(backend=backend, arch=arch),
                patch.object(installer.platform, "system", return_value="Linux"),
                patch.object(installer.subprocess, "run", return_value=Mock(returncode=0, stdout=f"Name: {arch}")),
            ):
                step = installer.linux_bootstrap_torch_step(backend)
                command = installer.pip_install_command(Path("python"), step)
                self.assertEqual(command[command.index(option) + 1], source)
                self.assertEqual({p.split("==")[0] for p in command if "==" in p},
                                 {"torch", "torchvision", "torchaudio"})
                variant = "gpu" if backend == "cuda" else "cpu"
                self.assertIn(f"audio-separator[{variant}]==0.41.1", installer.get_requirement_specifiers(backend))

    def test_only_gfx1151_selects_the_new_rocm_plan(self):
        legacy = {"id": "legacy", "steps": []}
        for architecture, selected in (("gfx1151", True), ("gfx1100", False)):
            with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.subprocess, "run", return_value=Mock(returncode=0, stdout=f"Name: {architecture}")):
                result = installer.select_rocm_architecture_plan(legacy, "rocm")
                self.assertEqual(result.get("id") == "linux-rocm-gfx1151-7.2", selected)
                self.assertIs(installer.select_rocm_architecture_plan(legacy, "cuda"), legacy)
        with patch.object(installer.platform, "system", return_value="Windows"):
            self.assertIs(installer.select_rocm_architecture_plan(legacy, "rocm"), legacy)

    def test_rocm_shared_pools_exclude_cpu_and_do_not_double_count(self):
        output = """Agent 1
Device Type: CPU
Segment: GLOBAL; FLAGS: FINE GRAINED
Size: 127098492(0x0) KB
Allocatable: TRUE
Agent 2
Device Type: GPU
Segment: GLOBAL; FLAGS: COARSE GRAINED
Size: 102400000(0x0) KB
Allocatable: TRUE
Segment: GLOBAL; FLAGS: EXTENDED FINE GRAINED
Size: 102400000(0x0) KB
Allocatable: TRUE
Segment: GROUP
Size: 64(0x0) KB
Allocatable: FALSE
"""
        self.assertEqual(installer._rocm_gpu_pool_memory_mb(output), 100000)
        self.assertEqual(installer._rocm_gpu_pool_memory_mb(output.replace("Device Type: GPU", "Device Type: CPU")), 0)
        with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.subprocess, "run", return_value=Mock(returncode=1, stdout=output)):
            self.assertIsNone(installer._probe_rocm_gpu())

    def test_rocm_architecture_tracks_the_single_gpu_agent(self):
        cpu = "Agent 1\nName: gfx000\nDevice Type: CPU\n"
        gpu = "Agent 2\nName: gfx1151\nDevice Type: GPU\n"
        self.assertEqual(installer._rocm_gpu_architecture(cpu+gpu), "gfx1151")
        self.assertEqual(installer._rocm_gpu_architecture(cpu), "")
        self.assertEqual(installer._rocm_gpu_architecture(gpu+"Agent 3\nName: gfx1100\nDevice Type: GPU\n"), "")

    def test_rocm_probe_preserves_native_generation_eligibility_and_memory_gate(self):
        for memory_mb, expected in ((8192, True), (2048, False)):
            with (
                self.subTest(memory_mb=memory_mb),
                patch.object(installer.platform, "system", return_value="Linux"),
                patch.object(installer, "_get_system_memory_mb", return_value=32768),
                patch.object(installer, "_probe_nvidia_gpu", return_value=None),
                patch.object(installer, "_probe_rocm_gpu", return_value={
                    "gpuBackend": "rocm", "gpuMemoryMb": memory_mb,
                    "gpuMemoryDetected": True,
                }),
            ):
                detected = installer.probe_hardware_requirements()
                compatibility = installer.evaluate_feature_compatibility(detected)
                self.assertIn("rocm", detected["requirements"][installer.FEATURE_AUDIO_GENERATION]["supportedGpuBackends"])
                self.assertEqual(compatibility[installer.FEATURE_AUDIO_GENERATION]["compatible"], expected)

    def test_original_ace_metal_eligibility_uses_unified_memory_and_native_macos_14(self):
        for os_name, machine, version, ram, eligible in (
            ("Darwin", "arm64", "14.0", 16384, True),
            ("Darwin", "arm64", "15.3", 8192, False),
            ("Darwin", "arm64", "13.6", 32768, False),
            ("Darwin", "arm64", "", 32768, False),
            ("Darwin", "x86_64", "15.3", 32768, False),
            ("Linux", "arm64", "15.3", 32768, False),
        ):
            with (
                self.subTest(platform=os_name, machine=machine, version=version, ram=ram),
                patch.object(installer.platform, "system", return_value=os_name),
                patch.object(installer.platform, "machine", return_value=machine),
                patch.object(installer.platform, "mac_ver", return_value=(version, (), machine)),
                patch.object(installer, "_get_system_memory_mb", return_value=ram),
                patch.object(installer, "_probe_nvidia_gpu", return_value=None),
                patch.object(installer, "_probe_rocm_gpu", return_value=None),
            ):
                detected = installer.probe_hardware_requirements()
                features = installer.evaluate_feature_compatibility(detected)
                audio = features[installer.FEATURE_AUDIO_GENERATION]
                self.assertEqual(audio["compatible"], eligible)
                self.assertTrue(features[installer.FEATURE_STEM_SEPARATION]["compatible"])
                if eligible:
                    self.assertEqual(audio["detectedGpuBackend"], "mps")
                    self.assertIn("mps", audio["supportedGpuBackends"])
                    self.assertEqual(detected["gpuMemoryMb"], ram)

    def test_no_gpu_8gb_ram_allows_stem_only_and_skips_audio_backend_steps(self):
        selected_features = installer.filter_compatible_features(
            [installer.FEATURE_STEM_SEPARATION],
            hardware(8192),
        )
        self.assertEqual(selected_features, [installer.FEATURE_STEM_SEPARATION])

        install_plan = {
            "id": "test-plan",
            "steps": [
                {
                    "type": "pip_install",
                    "description": "Install audio-separator runtime",
                    "features": [installer.FEATURE_STEM_SEPARATION],
                    "packages": ["audio-separator[cpu]==0.35.0"],
                },
                {
                    "type": "pip_install",
                    "description": "Install ACE-Step runtime dependencies",
                    "features": [installer.FEATURE_AUDIO_GENERATION],
                    "packages": ["ace-step==0.2.0"],
                },
            ],
        }

        with (
            patch.object(installer, "stream_step") as stream_step,
            patch.object(installer, "emit", Mock()),
            patch.object(installer, "log_event", Mock()),
            patch.object(installer, "write_log", Mock()),
        ):
            installer.apply_backend_install_plan(
                Path("python"),
                Path("runtime"),
                install_plan,
                backend_requested="cpu",
                selected_features=selected_features,
                install_source="downloadedRuntime",
                requires_external_python=False,
                python_detected=False,
                build_runtime_mode="downloaded-runtime",
            )

        stream_step.assert_called_once()
        command = stream_step.call_args.args[0]
        self.assertIn("audio-separator[cpu]==0.35.0", command)
        self.assertNotIn("ace-step==0.2.0", command)

    def test_no_gpu_blocks_audio_generation_before_download(self):
        selected_features = installer.filter_compatible_features(
            [installer.FEATURE_AUDIO_GENERATION],
            hardware(16384),
        )
        payload = installer.build_feature_payload(
            [installer.FEATURE_AUDIO_GENERATION],
            hardware(16384),
        )

        self.assertEqual(selected_features, [])
        self.assertIn(
            "supported GPU with at least 8 GB memory was not detected",
            installer.hardware_block_message([installer.FEATURE_AUDIO_GENERATION], payload),
        )

    def test_cuda_gpu_with_16gb_ram_and_8gb_vram_allows_audio_generation(self):
        selected_features = installer.filter_compatible_features(
            [installer.FEATURE_AUDIO_GENERATION],
            hardware(16384, gpu_backend="cuda", gpu_memory_mb=8192),
        )
        payload = installer.build_feature_payload(
            selected_features,
            hardware(16384, gpu_backend="cuda", gpu_memory_mb=8192),
        )

        self.assertEqual(selected_features, [installer.FEATURE_AUDIO_GENERATION])
        self.assertTrue(payload[installer.FEATURE_AUDIO_GENERATION]["compatible"])
        self.assertFalse(payload[installer.FEATURE_AUDIO_GENERATION]["blocked"])

    def test_4gb_ram_blocks_stem_separation_before_download(self):
        selected_features = installer.filter_compatible_features(
            [installer.FEATURE_STEM_SEPARATION],
            hardware(4096),
        )
        payload = installer.build_feature_payload(
            [installer.FEATURE_STEM_SEPARATION],
            hardware(4096),
        )

        self.assertEqual(selected_features, [])
        self.assertIn(
            "at least 8 GB system RAM is required",
            installer.hardware_block_message([installer.FEATURE_STEM_SEPARATION], payload),
        )

    def test_native_bridge_keeps_legacy_boolean_install_as_stem_default(self):
        stem_separator_source = (REPO_ROOT / "Source" / "StemSeparator.cpp").read_text(encoding="utf-8")
        main_component_source = (REPO_ROOT / "Source" / "MainComponent.cpp").read_text(encoding="utf-8")
        installer_source = (REPO_ROOT / "tools" / "install_ai_tools.py").read_text(encoding="utf-8")

        self.assertIn('options->setProperty("selectedFeatures", selectedFeatures);', stem_separator_source)
        self.assertIn('selectedFeatures.add(kFeatureStemSeparation);', stem_separator_source)
        self.assertIn('args[0].isString()', main_component_source)
        self.assertIn('audioEngine.installAiTools(userConfirmedDownload)', main_component_source)
        self.assertIn("available=stem_separation_ready", installer_source)
        self.assertIn("musicGenerationReady=FEATURE_AUDIO_GENERATION in install_features and music_generation_ready", installer_source)


if __name__ == "__main__":
    unittest.main()

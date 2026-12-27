import { describe, expect, it } from "vitest";
import { deviceFacts, hardwareGuidance } from "../utils/aiHardwareGuidance";
import { ACE_STEP_MODEL_ID, ACE_MUSIC_FLASH_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID, STABLE_AUDIO_3_MODEL_ID } from "../data/aiWorkflows";
import { aiModelReadiness } from "../utils/aiReadiness";
import type { AiToolsStatus } from "../services/NativeBridge";

const mac = { platform: "darwin", gpuBackend: "mps", systemRamMb: 16384, gpuMemoryMb: 16384 };
const evo = { platform: "linux", gpuBackend: "rocm", gpuArchitecture: "gfx1151", systemRamMb: 124000, gpuMemoryMb: 99000 };
const cuda = { platform: "windows", gpuBackend: "cuda", systemRamMb: 32768, gpuMemoryMb: 8192 };

describe("hardware guidance", () => {
  it("leaves incomplete hardware detection neutral and never treats unknown memory as zero", () => {
    expect(deviceFacts()).toEqual([]);
    expect(deviceFacts({ gpuBackend: "none", systemRamMb: 0, gpuMemoryMb: -1 })).toEqual([]);
    expect(deviceFacts({ ...cuda, gpuMemoryDetected: false }).join(" ")).not.toMatch(/VRAM/);
    for (const model of ["deformer", "yue2", "qwen4", "stock", "voice-design", "opus", "m2m100"] as const)
      expect(hardwareGuidance(model, {})).not.toMatch(/unsupported|incompatible|not supported|failed|more than this computer/i);
    for (const model of [ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID])
      expect(aiModelReadiness({} as AiToolsStatus, model).checks[0].value).toBe("Not verified");
  });
  it("distinguishes the supported CPU path from a GPU requirement", () => {
    expect(hardwareGuidance("stemSeparation", mac)).toMatch(/8 GiB RAM/);
    expect(hardwareGuidance("deformer", mac)).toContain("Automatic uses CPU");
    expect(hardwareGuidance("deformer", { ...mac, systemRamMb: 32768 })).not.toContain("Automatic uses CPU");
    expect(hardwareGuidance("yue2", { ...mac, systemRamMb: 24576 })).not.toContain("Automatic uses CPU");
    expect(hardwareGuidance("qwen4", mac)).toContain("from disk");
    expect(hardwareGuidance("yue2", cuda)).toContain("normally chooses CPU");
    expect(hardwareGuidance("yue2", { ...cuda, gpuMemoryMb: 11264 })).not.toContain("normally chooses CPU");
  });
  it("does not double-count unified memory or report a ROCm pool as dedicated VRAM", () => {
    expect(deviceFacts(mac)).toEqual(["16 GiB unified memory", "Apple Metal"]);
    expect(deviceFacts(evo).join(" ")).toMatch(/gfx1151.*GPU pool/);
    expect(deviceFacts(evo).join(" ")).not.toContain("VRAM");
    expect(deviceFacts({ ...cuda, gpuMemoryMb: 8191 }).join(" ")).toContain("7.9 GiB VRAM");
  });
  it("defers Flash eligibility on Linux gfx1151 to the shared memory check", () => {
    for (const hw of [evo, { ...evo, gpuMemoryMb: 2048 }, { ...evo, gpuMemoryDetected: false }]) {
      const guidance = hardwareGuidance(ACE_MUSIC_FLASH_MODEL_ID, hw);
      expect(guidance).toMatch(/Setup checks ROCm 7\.2.*shared RAM.*AMD GPU/);
      expect(guidance).toContain("Available RAM varies");
      expect(guidance).toContain("stereo audio on the CPU");
      expect(guidance).toContain("several minutes");
      expect(guidance).not.toMatch(/dedicated|passed|ready|supported|incompatible/i);
    }
    for (const hw of [mac, cuda, {}, { ...evo, platform: "windows" },
      { ...evo, gpuBackend: "none" }, { ...evo, gpuArchitecture: "gfx1100" }]) {
      const guidance = hardwareGuidance(ACE_MUSIC_FLASH_MODEL_ID, hw);
      expect(guidance).toContain("driver 580");
      expect(guidance).not.toContain("ROCm 7.2");
    }
  });
  it("only credits a verified accelerator and respects CPU-only installs", () => {
    expect(hardwareGuidance("deformer", evo)).not.toContain("passed");
    expect(hardwareGuidance("deformer", evo, "original", { ready: true })).toContain("Verify and repair DeFormer");
    expect(hardwareGuidance("deformer", evo, "original", { ready: false })).not.toContain("Verify and repair");
    expect(hardwareGuidance("deformer", evo, "original", { torchBackend: "rocm7.2", gpuVerified: false })).toContain("Automatic will use CPU");
    expect(hardwareGuidance("deformer", evo, "original", { torchBackend: "rocm7.2", gpuVerified: true })).toContain("ROCm passed");
    expect(hardwareGuidance("deformer", evo, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: true })).toContain("on this GPU");
    expect(hardwareGuidance("deformer", evo, "original", { torchBackend: "cpu" })).toContain("runtime uses CPU");
    expect(hardwareGuidance("yue2", evo)).toContain("Setup tests ROCm 7.2");
    const dedicatedOnly = { ...evo, gpuMemoryMb: 2048 };
    expect(hardwareGuidance("yue2", dedicatedOnly)).toContain("Setup tests ROCm 7.2");
    expect(hardwareGuidance("yue2", dedicatedOnly, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: true })).toContain("ROCm passed");
    expect(hardwareGuidance("yue2", evo, "original", { ready: true, torchBackend: "cpu" })).toContain("Verify and repair YuE2");
    expect(hardwareGuidance("yue2", evo, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: true })).toContain("ROCm passed");
    expect(hardwareGuidance("yue2", evo, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: true })).toContain("CPU decodes");
    expect(hardwareGuidance("yue2", evo, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: false })).not.toContain("CPU decodes");
    expect(hardwareGuidance("yue2", evo, "original", { ready: true, torchBackend: "rocm7.2", gpuVerified: false })).toContain("Automatic uses CPU");
    expect(hardwareGuidance("yue2", cuda, "original", { torchBackend: "cu128", gpuVerified: true })).toContain("normally chooses CPU");
  });
  it("keeps requirements specific to the model and precision", () => {
    expect(hardwareGuidance(ACE_STEP_MODEL_ID, mac)).toContain("16 GiB unified");
    expect(hardwareGuidance(ACE_STEP_MODEL_ID, cuda)).toContain("8 GiB of GPU");
    expect(hardwareGuidance(STABLE_AUDIO_3_MODEL_ID, cuda)).not.toContain("Requires 16");
    expect(hardwareGuidance(MINIMAX_MUSIC_3_MODEL_ID, mac)).toContain("full-precision test");
    expect(hardwareGuidance(MINIMAX_MUSIC_3_MODEL_ID, cuda)).not.toContain("more than this computer");
    for (const model of [ACE_STEP_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID, STABLE_AUDIO_3_MODEL_ID]) {
      const int8 = hardwareGuidance(model, cuda, "int8");
      expect(int8).toContain("requires NVIDIA CUDA");
      expect(int8).not.toContain("47 GiB");
    }
  });
});

import {
  ACE_MUSIC_FLASH_MODEL_ID, ACE_STEP_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID,
  STABLE_AUDIO_3_MODEL_ID, type AiMusicModelId,
} from "../data/aiWorkflows";
import type { AiHardwareStatus } from "../services/NativeBridge";
import type { ModelSetupTarget } from "../services/aiSetup";
import type { HubRuntimeInfo } from "../services/hubModels";

export type SetupModel = "stemSeparation" | AiMusicModelId | ModelSetupTarget;

function measured(value?: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function size(mb: number) {
  const gib = mb / 1024;
  // Do not round a measurement just below a requirement up to the threshold.
  return (gib < 0.1 ? "<0.1" : String(Math.floor(gib * 10) / 10)) + " GiB";
}

export function deviceFacts(hw?: AiHardwareStatus): string[] {
  const ram = measured(hw?.systemRamMb);
  const backend = hw?.gpuBackend?.toLowerCase();
  const gpuMemory = hw?.gpuMemoryDetected === false ? undefined : measured(hw?.gpuMemoryMb);
  const info: string[] = [];
  if (ram) info.push(size(ram) + (backend === "mps" ? " unified memory" : " RAM"));
  if (backend === "mps") info.push("Apple Metal");
  else if (backend === "cuda" || backend === "rocm") {
    const name = backend === "cuda" ? hw?.gpuName?.trim() || "NVIDIA CUDA" : "AMD ROCm";
    info.push([name, backend === "rocm" && hw?.gpuArchitecture, gpuMemory &&
      size(gpuMemory) + (backend === "rocm" ? " GPU pool" : " VRAM")].filter(Boolean).join(" · "));
  } else if (backend === "directml") info.push("DirectML");
  else if (ram) info.push("GPU unverified");
  return info;
}

// Host detection, a successful runtime probe and the memory available for a
// specific job are different facts. Only the native installer enforces limits.
export function hardwareGuidance(model: SetupModel, hw?: AiHardwareStatus,
  variant: "original" | "int8" = "original", runtime?: HubRuntimeInfo): string {
  const ram = measured(hw?.systemRamMb);
  const backend = hw?.gpuBackend?.toLowerCase();
  const gpu = hw?.gpuMemoryDetected === false ? undefined : measured(hw?.gpuMemoryMb);
  const isMac = hw?.platform === "darwin";
  const evo = hw?.platform === "linux" && backend === "rocm" && hw.gpuArchitecture === "gfx1151";
  if (variant === "int8" && (model === ACE_STEP_MODEL_ID || model === STABLE_AUDIO_3_MODEL_ID || model === MINIMAX_MUSIC_3_MODEL_ID))
    return "INT8 requires NVIDIA CUDA. Setup also needs space for the original weights. Available memory is checked before generation.";
  switch (model) {
    case "stemSeparation":
      return "Requires 8 GiB RAM. CPU works without a dedicated GPU. Long recordings take more time on CPU.";
    case ACE_STEP_MODEL_ID:
      return isMac ? "Requires Apple silicon, macOS 14 or later and 16 GiB unified memory. Longer songs need more working memory."
        : "Requires 16 GiB RAM and a supported CUDA or ROCm GPU with 8 GiB of GPU memory. Longer songs need more working memory.";
    case ACE_MUSIC_FLASH_MODEL_ID:
      if (evo)
        return "Setup checks ROCm 7.2 and how much shared RAM this AMD GPU can use. Available RAM varies as other apps run. Flash generates music on the GPU and converts it to stereo audio on the CPU. Startup can take several minutes.";
      return "Flash checks for Apple silicon, Linux ROCm or an NVIDIA GPU with driver 580 or newer. It may count only dedicated GPU memory on systems with shared RAM. You can also connect to a running Flash service.";
    case STABLE_AUDIO_3_MODEL_ID:
      return "Setup converts the weights and checks that they load. CPU generation can be slow. Shorter clips use less working memory.";
    case MINIMAX_MUSIC_3_MODEL_ID:
      return (ram && ram < 46.74 * 1024 && (backend === "mps" || backend === "none")
        ? "Our full-precision test needed about 47 GiB of available RAM, more than this computer has."
        : "Our full-precision test needed about 47 GiB of available RAM. GPU and offload requirements vary.") +
        " Allow 26.6 GiB for weights plus room for the download cache and runtime.";
    case "deformer":
    case "yue2": {
      const stems = model === "deformer";
      const torch = runtime?.torchBackend;
      const cpuOnMac = backend === "mps" && ram && ram < (stems ? 32 : 24) * 1024;
      const driver = torch?.startsWith("rocm") ? "ROCm" : torch?.startsWith("cu") ? "CUDA" : torch === "metal" ? "Metal" : "";
      // A Radeon 8060S may report only its dedicated allocation here. The
      // generation worker checks the actual shared pool through PyTorch.
      const lowGpu = !stems && !evo && (backend === "cuda" || backend === "rocm") && gpu && gpu < 11 * 1024;
      const route = evo && runtime?.ready && (torch !== "rocm7.2" || runtime.gpuVerified !== true)
        ? "Automatic uses CPU with this installation. Choose Verify and repair " + (stems ? "DeFormer" : "YuE2") + " to set up and test ROCm 7.2."
        : torch === "cpu" ? "The installed runtime uses CPU."
        : runtime?.gpuVerified === false ? "Setup could not verify GPU processing. Automatic will use CPU. Verify and repair to test again."
        : cpuOnMac ? "Automatic uses CPU on Macs with less than " + (stems ? 32 : 24) + " GiB of unified memory."
        : lowGpu ? "Automatic normally chooses CPU with this much GPU memory."
        : !stems && evo && !runtime?.gpuVerified
          ? "Setup tests ROCm 7.2 on this AMD GPU. Automatic uses CPU if the test fails or free GPU memory is low when the song starts."
        : driver && runtime?.gpuVerified ? driver + " passed the setup test. Available memory can still limit a job."
        : "Automatic checks acceleration when the job starts. You can also select CPU.";
      return route + (stems ? (evo && runtime?.gpuVerified && torch === "rocm7.2"
        ? " Even on this GPU, a short clip can take minutes to separate. Try a few seconds first."
        : " On CPU, even a few seconds can take several minutes. Try a short clip first.")
        : (evo && runtime?.gpuVerified && torch === "rocm7.2"
          ? " When the GPU is available, it generates the music and the CPU decodes the final stereo audio."
          : " GPU generation requires BF16 support. A full song can take a long time on CPU.") +
          (cpuOnMac ? " Close other memory-intensive apps before generating a full song." : ""));
    }
    case "qwen4":
      return (isMac && ram && ram < 35184587040 / 1048576 + 4096
        ? "This Mac reads the weights from disk on CPU. A short draft can take several minutes."
        : "Drafting can take several minutes when the weights do not fit in memory.") +
        " Requires Apple silicon on macOS or x64 on Windows or Linux.";
    case "stock":
      return "Uses the CPU. No dedicated graphics card is required.";
    case "qwen3-local":
      return "Uses the CPU. Longer scripts take more time. Preview a short sentence before generating a scene.";
    case "voice-design":
      return "Uses the Qwen3-TTS runtime on CPU. Generating several voice previews can take time.";
    case "indicf5-local":
    case "banglabox-local":
      return isMac ? "Uses CPU on this Mac. One sentence can take a minute or more."
        : "CPU works without a dedicated GPU. The CUDA option requires an NVIDIA GPU and compatible driver.";
    case "whisper-en":
    case "whisper-multi":
      return "Uses the local speech runtime on CPU. Long recordings take longer to transcribe and align.";
    case "opus":
      return "Runs on CPU. This compact model translates English to Spanish only.";
    case "m2m100":
      return "Runs on CPU. This multilingual model uses more memory than OPUS. Try a single line first.";
  }
}

import { describe, expect, it } from "vitest";
import modalSource from "../components/AiToolsSetupModal.tsx?raw";
import bridgeSource from "../services/NativeBridge.ts?raw";
import storeSource from "../store/useDAWStore.ts?raw";
import mainComponentSource from "../../../Source/MainComponent.cpp?raw";
import stemSeparatorSource from "../../../Source/StemSeparator.cpp?raw";

describe("AI feature installer contract", () => {
  it("defaults the setup checklist to requested compatible features or stem separation", () => {
    expect(modalSource).toContain("const AI_FEATURES: AiFeatureId[] = [\"stemSeparation\", \"audioGeneration\"]");
    expect(modalSource).toContain("function defaultSelectedFeatures");
    expect(modalSource).toContain("if (requestedFeature)");
    expect(modalSource).toContain("return stem.compatible && !stem.ready ? [\"stemSeparation\"] : []");
  });

  it("keeps incompatible Audio Generation disabled while Stem Separation remains selectable", () => {
    expect(modalSource).toContain("function buildSetupCatalog");
    expect(modalSource).toContain("const setupBlocked = !selectedItem.compatible");
    expect(modalSource).toContain("item.disabledReason : statusLabel(item)");
    expect(modalSource).toContain("Hardware not supported");
    expect(modalSource).toContain("if (!selectedItem.compatible) return renderBlockedPane();");
    expect(modalSource).toContain("16 GB of unified memory");
    expect(modalSource).toContain("8 GB of GPU memory");
    expect(modalSource).toContain("CPU-only machines are supported.");
  });

  it("sends modular feature selections over the native bridge", () => {
    expect(bridgeSource).toContain("export type AiFeatureId = \"stemSeparation\" | \"audioGeneration\"");
    expect(bridgeSource).toContain("selectedFeatures?: AiFeatureId[]");
    expect(bridgeSource).toContain("requestedFeature?: AiFeatureId");
    expect(bridgeSource).toContain("JSON.stringify(options)");
  });

  it("keeps old install calls as a stem-separation default in the store", () => {
    expect(storeSource).toContain("options.requestedFeature ?? \"stemSeparation\"");
    expect(storeSource).toContain("selectedFeatures: [\"stemSeparation\"]");
  });

  it("exposes Hub setup with optional local import and model license acknowledgement", () => {
    expect(modalSource).toContain("STABLE_AUDIO_MODEL_URL");
    expect(modalSource).toContain("Open Hugging Face Model Page");
    expect(modalSource).toContain("Download and Set Up");
    expect(modalSource).toContain("Import Local Model");
    expect(modalSource).toContain("nativeBridge.browseForFolder");
    expect(modalSource).not.toContain("C:\\\\Users\\\\");
    expect(modalSource).not.toContain("srvds");
    expect(modalSource).not.toContain("Use Downloads Folder");
    expect(modalSource).toContain("Cancel Setup");
    expect(modalSource).toContain("stableAudioSelectedFolder");
    expect(modalSource).toContain("modelId: selectedItem.modelId ?? STABLE_AUDIO_3_MODEL_ID");
    expect(modalSource).toContain("stableAudioLicenseAccepted");
    expect(modalSource).toContain("Hugging Face read token (optional)");
    expect(bridgeSource).toContain("stableAudioModelPath?: string");
    expect(bridgeSource).toContain("stableAudioLicenseAccepted?: boolean");
    expect(bridgeSource).toContain("modelId?: AiMusicModelId");
    expect(mainComponentSource).toContain(".withNativeFunction (\"browseForFolder\"");
    expect(mainComponentSource).toContain("canSelectDirectories");
  });

  it("validates Stable Audio 3 folder layout and license before import", () => {
    expect(stemSeparatorSource).toContain("*.safetensors");
    expect(stemSeparatorSource).not.toContain("git+https://github.com/Stability-AI/stable-audio-3.git");
    expect(stemSeparatorSource).toContain("complete model weights (including every indexed shard)");
    expect(stemSeparatorSource).toContain("Diffusers audio setup requires accepting");
    expect(stemSeparatorSource).toContain("downloadRequested && ! installOptions.userConfirmedDownload");
    expect(stemSeparatorSource).toContain("stable_audio_model_layout_invalid");
    expect(stemSeparatorSource).toContain("stable_audio_import_requested");
    expect(stemSeparatorSource).toContain("stable_audio_command_started");
    expect(stemSeparatorSource).toContain("Diffusers audio dependencies can take several minutes to install.");
    expect(stemSeparatorSource).toContain("stable_audio_command_cancelled");
    expect(stemSeparatorSource).toContain("copyModelSnapshot(source, importRoot, aiToolsCancelRequested, error)");
    expect(stemSeparatorSource).not.toContain("source.copyDirectoryTo(importRoot)");
  });

  it("keeps Stable Audio runtime separate from the ACE runtime", () => {
    expect(stemSeparatorSource).toContain("getStableAudioRuntimeRoot");
    expect(stemSeparatorSource).toContain("diffusers-audio-runtime");
    expect(stemSeparatorSource).toContain("Installing Diffusers audio PyTorch runtime for this machine");
    expect(stemSeparatorSource).toContain("https://github.com/huggingface/diffusers/archive/");
    expect(stemSeparatorSource).toContain("stable_audio_flash_attention_skipped");
    expect(stemSeparatorSource).toContain("PyTorch attention fallback");
  });

  it("keeps Stable Audio install options intact through the store action", () => {
    expect(storeSource).toContain("const isStableAudioImport = isDiffusersImportModel(options.modelId)");
    expect(storeSource).toContain("...options");
    expect(storeSource).toContain("Diffusers audio setup is starting in the background.");
  });

  it("sanitizes internal ACE runtime paths from setup UI copy", () => {
    expect(modalSource).toContain("function sanitizeSetupMessage");
    expect(modalSource).toContain("ACE-Step runtime files are missing. Repair or reinstall ACE-Step Audio Generation setup.");
    expect(modalSource).toContain("displayActivityLines");
  });
});

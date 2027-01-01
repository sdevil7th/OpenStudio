import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { phoneMixName, phoneMixRange } from "../platform/project/phoneMix";
import { getProjectEditRevision } from "../utils/projectLifetime";
import { beginRenderBatch } from "../utils/renderBatch";
import { prepareForManualRender } from "../utils/renderPreparation";
import { nativeBridge } from "./NativeBridge";

// Keep account credentials out of the native project, including its undo log.
// The user submits only the rendered WAV via their linked Studio workspace.
export async function preparePhoneMix(parent: string, current: () => boolean, signal: AbortSignal) {
  if (!nativeBridge.hasNativeBackend()) throw Error("Open this project in the desktop app.");
  const read = useDAWStore.getState;
  const batch = beginRenderBatch(read);
  try {
    const idle = () => {
      signal.throwIfAborted();
      batch.assertCurrent();
      const s = read();
      if (!current() || s.transport.isPlaying || s.isProjectLoading || s.projectRestoreError || commandManager.isBusy())
        throw Error("Stop transport and finish editing before preparing the mix.");
    };
    await prepareForManualRender(read().syncClipsWithBackend, "phone", idle);
    idle();
    const state = read();
    const revision = getProjectEditRevision();
    const unchanged = () => {
      idle();
      const now = read();
      if (revision !== getProjectEditRevision() || state.tracks !== now.tracks ||
          state.masterVolume !== now.masterVolume || state.masterPan !== now.masterPan ||
          state.masterFinish !== now.masterFinish || state.masterFxCount !== now.masterFxCount ||
          state.masterMono !== now.masterMono || state.isMasterMuted !== now.isMasterMuted ||
          state.masterAutomationLanes !== now.masterAutomationLanes || state.tempoMarkers !== now.tempoMarkers ||
          state.transport.tempo !== now.transport.tempo || state.projectPersistentId !== now.projectPersistentId)
        throw Error("The project changed. Prepare a fresh copy before sending it to your phone.");
    };
    const range = phoneMixRange(state.tracks);
    const result = await state.collectProjectMedia(parent);
    unchanged();
    const path = result.projectPath;
    if (!result.success || result.missing?.length || !path || !/[/\\]session\.osproj$/.test(path))
      throw Error(result.error || "Collection was incomplete. Check the project media.");
    // Native readback resolves relative paths. The collected file still uses
    // project-relative-v1 on disk, checked again before importing the WAV.
    const descriptor = await nativeBridge.loadProjectFromFile(path);
    if (descriptor.length > 8 * 1024 * 1024 || new Blob([descriptor]).size > 8 * 1024 * 1024)
      throw Error("The collected descriptor is too large for the 8 MiB phone transfer limit.");
    const saved = JSON.parse(descriptor);
    unchanged();
    if (saved.projectPersistentId !== state.projectPersistentId)
      throw Error("The collected project does not match this session.");
    const filePath = path.slice(0, -"session.osproj".length) + phoneMixName(saved.projectPersistentId, saved.savedAt);
    if (await nativeBridge.fileExists(filePath)) throw Error("An existing mix would be overwritten. Choose a new folder.");
    unchanged();
    const rendered = await nativeBridge.renderProject({
      source: "master", ...range, filePath, format: "wav", sampleRate: 48000,
      bitDepth: 32, channels: 2, normalize: false, includeMetronome: false, signal,
    });
    unchanged();
    if (!rendered || !await nativeBridge.fileExists(filePath))
      throw Error("No confirmed mix. Keep the original project and prepare a fresh copy.");
    unchanged();
    return path;
  } finally {
    batch.release();
  }
}

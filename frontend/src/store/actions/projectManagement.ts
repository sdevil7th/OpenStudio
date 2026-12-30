import type { StoreApi } from "zustand";
import type { DAWActions, DAWState } from "../useDAWStore";
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { recordingInProgress } from "../../utils/recordingStop";
import {
  mediaPathKey,
  projectMediaInventory,
  relinkMediaDocument,
  type MediaDocument,
} from "../../utils/projectMedia";
import { getTrackYPositions } from "../useDAWStore";
import { resetSyncCache } from "./clips";
import { modifiedAfterReplay, rememberCleanProject } from "./project";
import { usePitchEditorStore } from "../pitchEditorStore";

type SetFn = StoreApi<DAWState & DAWActions>["setState"];
type GetFn = StoreApi<DAWState & DAWActions>["getState"];
export const projectManagementActions = (set: SetFn, get: GetFn) => ({
  revealProjectTrack: (id: string) => {
    const state = get(),
      track = state.tracks.find((item) => item.id === id);
    if (!track || state.isProjectLoading || commandManager.isBusy())
      return false;
    const parents = new Set<string>();
    let parent = track.parentFolderId;
    while (parent && !parents.has(parent)) {
      parents.add(parent);
      parent = state.tracks.find((item) => item.id === parent)?.parentFolderId;
    }
    const changes = state.tracks
      .filter((item) => parents.has(item.id) && item.folderCollapsed)
      .map((item) => item.id);
    if (changes.length) {
      if (state.globalLocked) return false;
      const apply = (collapsed: boolean) =>
        set((s) => ({
          tracks: s.tracks.map((item) =>
            changes.includes(item.id)
              ? { ...item, folderCollapsed: collapsed }
              : item,
          ),
          isModified: true,
        }));
      commandManager.execute({
        type: "REVEAL_PROJECT_TRACK",
        description: "Reveal track in folders",
        timestamp: Date.now(),
        execute: () => apply(false),
        undo: () => apply(true),
      });
    }
    get().selectTrack(id);
    const visible = get().getVisibleTracks(),
      index = visible.findIndex((item) => item.id === id);
    set({
      scrollY:
        getTrackYPositions(visible, get().trackHeight).trackYs[index] ?? 0,
    });
    return true;
  },
  relinkProjectMedia: async (
    mappings: ReadonlyArray<{ originalPath: string; newPath: string }>,
  ) => {
    const state = get(),
      epoch = getProjectEpoch();
    if (
      !mappings.length ||
      state.globalLocked ||
      state.transport.isPlaying ||
      recordingInProgress(state) ||
      state.isProjectLoading ||
      commandManager.isBusy()
    )
      return false;
    const inventory = projectMediaInventory(state),
      keys = new Set<string>();
    const validated: Array<{
      originalPath: string;
      newPath: string;
      sampleRate?: number;
      pictureIdentity?: {sourceSha256:string;sourceBytes:number;sourceModified:number};
    }> = [];
    const verifiedDestinations = new Map<string,string>();
    try {
      for (const mapping of mappings) {
        const key = mediaPathKey(mapping.originalPath);
        if (keys.has(key) || !inventory.some((item) => item.key === key))
          throw new Error(
            "The media selection changed. Refresh the inventory.",
          );
        keys.add(key);
        const item = inventory.find((item) => item.key === key)!;
        const picture = item.uses.some(u=>u.linkedKind==="linked-picture");
        if (
          !mapping.newPath ||
          (!picture && mapping.newPath === mapping.originalPath) ||
          !(await nativeBridge.fileExists(mapping.newPath))
        )
          throw new Error("The replacement file does not exist.");
        if (item.uses.some(u=>u.linkedKind)) {
          const {verifyLinkedRelocation}=await import("../../services/linkedMediaRecovery");
          const identity=await verifyLinkedRelocation(item,mapping.newPath);
          if(identity)verifiedDestinations.set(mapping.newPath, identity.sourceSha256);
          if(picture && identity) {
            const {sourceSha256,sourceBytes,sourceModified}=identity;
            validated.push({...mapping,pictureIdentity:{sourceSha256,sourceBytes,sourceModified}});
            continue;
          }
        }
        if (
          item.uses.some((use) => use.field !== "samplerSamplePath") ||
          !/\.sf2$/i.test(mapping.newPath)
        ) {
          const info = await nativeBridge.probeMediaFile(mapping.newPath);
          if (
            !info ||
            !Number.isFinite(info.duration) ||
            info.duration <= 0 ||
            !info.sampleRate
          )
            throw new Error("The replacement is not readable audio.");
          if (
            item.uses.some(
              (use) =>
                use.requiredEnd !== undefined &&
                use.requiredEnd > info.duration + 1 / info.sampleRate,
            )
          )
            throw new Error(
              "The replacement is shorter than a retained clip's source window. Choose the full original recording.",
            );
          validated.push({ ...mapping, sampleRate: info.sampleRate });
        } else validated.push(mapping);
      }
      if (
        epoch !== getProjectEpoch() ||
        get().tracks !== state.tracks ||
        get().clipLauncher !== state.clipLauncher ||
        get().aiGenerationHistory !== state.aiGenerationHistory ||
        get().productionDocument !== state.productionDocument ||
        get().stemSeparations !== state.stemSeparations ||
        get().metronomeClickPath !== state.metronomeClickPath ||
        get().metronomeAccentPath !== state.metronomeAccentPath ||
        get().globalLocked
      )
        return false;
      const before: MediaDocument = {
        tracks: state.tracks,
        clipLauncher: state.clipLauncher,
        aiGenerationHistory: state.aiGenerationHistory,
        productionDocument: state.productionDocument,
        stemSeparations: state.stemSeparations,
        metronomeClickPath: state.metronomeClickPath,
        metronomeAccentPath: state.metronomeAccentPath,
      };
      const after = relinkMediaDocument(before, validated);
      const repairKeys = new Set(validated.filter(m=>inventory.find(item=>item.key===mediaPathKey(m.originalPath))?.uses.some(u=>u.linkedKind))
        .flatMap(m=>[mediaPathKey(m.originalPath),mediaPathKey(m.newPath)]));
      const affectedClips = new Set(inventory.filter(item=>keys.has(item.key)).flatMap(item=>item.uses.flatMap(use=>use.clipId?[use.clipId]:[])));
      const assertCurrent = () => {
        if (epoch !== getProjectEpoch())
          throw new Error("The project changed during relinking.");
      };
      const synchronize = async (target: MediaDocument) => {
        if(repairKeys.size) {
          const {missingProjectAsset}=await import("../../services/linkedMediaRecovery");
          const pending=await Promise.all(projectMediaInventory(target).filter(item=>repairKeys.has(item.key)).map(item=>missingProjectAsset(item,true)));
          assertCurrent();
          const remaining=get().missingMediaFiles.filter(item=>item.kind==="nam" || !repairKeys.has(mediaPathKey(item.path)));
          const missing=[...remaining,...pending.filter(item=>item!==null)];
          set({missingMediaFiles:missing,showMissingMedia:missing.length>0});
        }
        await resetSyncCache();
        assertCurrent();
        await get().syncClipsWithBackend();
        assertCurrent();
        for (const track of target.tracks) {
          const old = before.tracks.find((item) => item.id === track.id),
            next = after.tracks.find((item) => item.id === track.id);
          if (
            old?.samplerSamplePath !== next?.samplerSamplePath &&
            track.samplerSamplePath
          ) {
            // Undo may intentionally restore an unavailable source; retain the
            // path for recovery while unloading the replacement sample.
            const exists = await nativeBridge.fileExists(
              track.samplerSamplePath,
            );
            assertCurrent();
            const accepted = exists
              ? await nativeBridge.setTrackSamplerSample(
                  track.id,
                  track.samplerSamplePath,
                  track.samplerRootNote ?? 60,
                )
              : await nativeBridge.clearTrackSamplerSample(track.id);
            if (!accepted)
              throw new Error("Sampler source could not be restored.");
          }
        }
        if (before.metronomeClickPath !== after.metronomeClickPath) {
          const path = target.metronomeClickPath;
          const exists = path && (await nativeBridge.fileExists(path));
          assertCurrent();
          if (!(await nativeBridge.setMetronomeClickSound(exists ? path : "")))
            throw new Error("Metronome source could not be restored.");
        }
        assertCurrent();
        if (before.metronomeAccentPath !== after.metronomeAccentPath) {
          const path = target.metronomeAccentPath;
          const exists = path && (await nativeBridge.fileExists(path));
          assertCurrent();
          if (!(await nativeBridge.setMetronomeAccentSound(exists ? path : "")))
            throw new Error("Accent source could not be restored.");
        }
        if (
          JSON.stringify(before.clipLauncher) !==
          JSON.stringify(after.clipLauncher)
        ) {
          const { launcherWireDocument, LAUNCH_QUANTIZE } = await import(
            "../../utils/clipLauncher"
          );
          if (
            !(await nativeBridge.setClipLauncherQuantize(
              LAUNCH_QUANTIZE.indexOf(target.clipLauncher.quantize),
            ))
          )
            throw new Error("Launcher timing could not be restored.");
          assertCurrent();
          const result = await nativeBridge.configureClipLauncher(
            crypto.randomUUID(),
            launcherWireDocument(target.clipLauncher, target.tracks),
          );
          if (!result.success)
            throw new Error(
              result.error || "Launcher media could not be prepared.",
            );
        }
      };
      let publishedOnce=false;
      rememberCleanProject(get());
      const publish = (document: MediaDocument) =>
        set(current => ({ ...document, isModified: modifiedAfterReplay({ ...current, ...document }) }));
      const apply = async (
        target: MediaDocument,
        fallback: MediaDocument,
      ) => {
        if (epoch !== getProjectEpoch()) return false;
        if (get().transport.isPlaying || recordingInProgress(get()))
          throw new Error(
            "Stop playback before relinking or replaying media history.",
          );
        if(target===after && publishedOnce && verifiedDestinations.size){
          const {identifyLinkedFile}=await import("../../services/linkedMediaRecovery");
          for(const [path,digest] of verifiedDestinations){
            const actual=await identifyLinkedFile(path,digest);
            const picture=validated.find(m=>m.newPath===path&&m.pictureIdentity)?.pictureIdentity;
            if(picture && (picture.sourceModified!==actual.sourceModified || picture.sourceBytes!==actual.sourceBytes))
              throw new Error("The relocated picture changed after Undo. Locate it again to refresh its identity.");
          }
          assertCurrent();
        }
        const current=get();
        if(current.pitchEditorClipId&&affectedClips.has(current.pitchEditorClipId)){
          usePitchEditorStore.getState().close();current.closePitchEditor();
        }
        if(current.audioWarpTarget&&affectedClips.has(current.audioWarpTarget))current.closeAudioWarpEditor();
        publish(target);
        try {
          await synchronize(target);
          if(target===after)publishedOnce=true;
          return true;
        } catch (error) {
          if (epoch === getProjectEpoch()) {
            publish(fallback);
            try {
              await synchronize(fallback);
            } catch (rollback) {
              set({
                projectRestoreError: `Media rollback failed: ${String(rollback)}. Reopen the saved project before saving.`,
              });
            }
          }
          throw error;
        }
      };
      const success = await commandManager.execute({
        type: "RELINK_PROJECT_MEDIA",
        description: `Relink ${mappings.length} project media file${mappings.length === 1 ? "" : "s"}`,
        timestamp: Date.now(),
        execute: () => apply(after, before),
        undo: () => apply(before, after),
      });
      if (!success && epoch === getProjectEpoch())
        get().showToast(
          commandManager.getError() || "Media could not be relinked.",
          "error",
        );
      return success;
    } catch (error) {
      if (epoch === getProjectEpoch()) get().showToast(String(error), "error");
      return false;
    }
  },
});

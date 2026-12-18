// @ts-nocheck
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { normalizeNAMCaptureType } from "../../utils/namCaptureType";

// @ts-nocheck
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SetFn = (...args: any[]) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GetFn = () => any;

export const clipLauncherActions = (set: SetFn, get: GetFn) => ({
    toggleTimecodeSettings: () =>
      set((s) => ({ showTimecodeSettings: !s.showTimecodeSettings })),

    // Missing Media Resolver
    resolveMissingMedia: (originalPath: string, newPath: string) => {
      return get().relinkProjectMedia([{originalPath,newPath}]);
    },
    resolveMissingNAMAsset: async (target: any, newPath: string) => {
      const slotPathKey =
        target?.slot === "pedal" ? "pedalModelPath" :
        target?.slot === "cab" ? "cabIRPath" :
        "ampModelPath";
      const address = {
        trackId: target?.trackId || "",
        chain: target?.chain || "track",
        fxIndex: Number(target?.fxIndex ?? -1),
      };
      const declaredCaptureType = normalizeNAMCaptureType(
        target?.captureType
        ?? target?.gearType
        ?? target?.lastSeenMetadata?.gear_type
        ?? target?.lastSeenMetadata?.gearType,
      );
      const declaredTypeKey =
        target?.slot === "pedal" ? "pedalDeclaredCaptureType"
          : target?.slot === "amp" ? "ampDeclaredCaptureType"
            : "";
      let ok = false;

      if (target?.compareSnapshot && (target?.compareSlot === "A" || target?.compareSlot === "B")) {
        const state = await nativeBridge.getBuiltInPluginState(address).catch(() => null);
        const uiState = { ...(state?.uiState || {}) };
        const compare = { ...(uiState.namRackCompare || {}) };
        const snapshots = { ...(compare.snapshots || {}) };
        const snapshot = { ...(snapshots[target.compareSlot] || {}) };
        const modelState = { ...(snapshot.modelState || {}) };
        modelState[slotPathKey] = newPath;
        if (declaredTypeKey) modelState[declaredTypeKey] = declaredCaptureType;
        if (target.slot === "pedal") delete modelState.clearPedalModel;
        if (target.slot === "amp") delete modelState.clearAmpModel;
        if (target.slot === "cab") delete modelState.clearCabIR;
        snapshot.modelState = modelState;
        snapshots[target.compareSlot] = snapshot;
        compare.snapshots = snapshots;
        compare.compareSlot = compare.compareSlot || "A";
        compare.schemaVersion = 1;
        uiState.namRackCompare = compare;
        ok = await nativeBridge.setBuiltInPluginState(address, { uiState }).catch(() => false);
      } else {
        ok = await nativeBridge.setBuiltInPluginState(
          address,
          {
            modelState: {
              [slotPathKey]: newPath,
              ...(declaredTypeKey ? { [declaredTypeKey]: declaredCaptureType } : {}),
            },
          },
        ).catch(() => false);
      }

      if (ok) {
        set({ isModified: true });
        get().showToast(`${target?.slot === "cab" ? "Cab IR" : "NAM model"} relinked`, "success");
      } else {
        get().showToast("Could not relink NAM asset", "error");
      }
      return Boolean(ok);
    },
    closeMissingMedia: () => set({ showMissingMedia: false }),

    // Sprint 17: Visual Improvements
    addRecentColor: (color) => {
      set((s) => {
        const filtered = s.recentColors.filter((c) => c !== color);
        return { recentColors: [color, ...filtered].slice(0, 8) };
      });
    },

    // Sprint 18: Interaction/Workflow
    toggleAutoScroll: () =>
      set((s) => ({ autoScrollDuringPlayback: !s.autoScrollDuringPlayback })),

    zoomToSelection: () => {
      const { timeSelection } = get();
      if (!timeSelection) return;
      const duration = timeSelection.end - timeSelection.start;
      if (duration <= 0) return;
      // Fit selection into ~80% of viewport
      const viewportWidth = document.querySelector("[data-workspace]")?.clientWidth ?? 800;
      const newPps = (viewportWidth * 0.8) / duration;
      set({
        pixelsPerSecond: Math.max(1, Math.min(1000, newPps)),
        scrollX: Math.max(0, timeSelection.start * newPps - viewportWidth * 0.1),
      });
    },


    selectAllMIDINotes: () => {
      const { pianoRollClipId, tracks } = get();
      if (!pianoRollClipId) return;
      const clip = tracks.flatMap((t) => t.clips).find((c) => c.id === pianoRollClipId);
      if (!(clip as any).notes) return;
      const midiClip = clip as any;
      if (midiClip.notes) {
        set({ selectedNoteIds: midiClip.notes.map((n: any) => n.id) });
      }
    },

    updateMIDINotes: (clipId: string, notes: any[]) => {
      set((s) => ({
        tracks: s.tracks.map((t) => ({
          ...t,
          clips: t.clips.map((c) =>
            c.id === clipId ? { ...c, notes } : c,
          ),
        })),
        isModified: true,
      }));
    },

    updateMIDINoteVelocity: (trackId, clipId, noteTimestamp, noteNumber, velocity) => {
      const track = get().tracks.find((t) => t.id === trackId);
      if (!track) return;
      const clip = track.midiClips.find((c) => c.id === clipId);
      if (!clip) return;
      const noteOnIdx = clip.events.findIndex((e) => e.type === "noteOn" && e.note === noteNumber && Math.abs(e.timestamp - noteTimestamp) < 0.001);
      if (noteOnIdx === -1) return;
      const oldVelocity = clip.events[noteOnIdx].velocity || 80;
      const clampedVelocity = Math.max(1, Math.min(127, Math.round(velocity)));
      const applyVel = (s: any, vel: number) => ({ tracks: s.tracks.map((t: any) => t.id === trackId ? { ...t, midiClips: t.midiClips.map((c: any) => c.id === clipId ? { ...c, events: c.events.map((e: any) => e.type === "noteOn" && e.note === noteNumber && Math.abs(e.timestamp - noteTimestamp) < 0.001 ? { ...e, velocity: vel } : e) } : c) } : t) });
      set((s) => ({ ...applyVel(s, clampedVelocity), isModified: true }));
      commandManager.push({ type: "midi_velocity", description: `Set velocity to ${clampedVelocity}`, timestamp: Date.now(), execute: () => { set((s) => applyVel(s, clampedVelocity)); }, undo: () => { set((s) => applyVel(s, oldVelocity)); } });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    updateMIDICCEvents: (trackId, clipId, newCCEvents) => {
      const track = get().tracks.find((t) => t.id === trackId);
      if (!track) return;
      const clip = track.midiClips.find((c) => c.id === clipId);
      if (!clip) return;
      const oldCCEvents = clip.ccEvents ? [...clip.ccEvents] : [];
      const applyCc = (s: any, evts: MIDICCEvent[]) => ({ tracks: s.tracks.map((t: any) => t.id === trackId ? { ...t, midiClips: t.midiClips.map((c: any) => c.id === clipId ? { ...c, ccEvents: evts } : c) } : t) });
      set((s) => ({ ...applyCc(s, newCCEvents), isModified: true }));
      commandManager.push({ type: "midi_cc", description: "Update MIDI CC events", timestamp: Date.now(), execute: () => { set((s) => applyCc(s, newCCEvents)); }, undo: () => { set((s) => applyCc(s, oldCCEvents)); } });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    setPianoRollScaleRoot: (root) => set({ pianoRollScaleRoot: root }),
    setPianoRollScaleType: (scaleType) => set({ pianoRollScaleType: scaleType }),

});

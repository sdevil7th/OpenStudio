import { create } from "zustand";
import { nativeBridge, type AudioMonitoringMode } from "../services/NativeBridge";
import type { Track } from "./useDAWStore";

type AudioMonitoringState = {
  mode: AudioMonitoringMode;
  status: "idle" | "loading" | "ready" | "saving" | "unavailable";
  load: () => Promise<void>;
  save: (mode: AudioMonitoringMode) => Promise<boolean>;
};

// Device preference owned by the audio engine. Changing projects or undoing
// a track edit must never change how the interface is monitored.
export const useAudioMonitoring = create<AudioMonitoringState>((set, get) => ({
  mode: "automatic",
  status: "idle",
  async load() {
    if (get().status !== "idle" && get().status !== "unavailable") return;
    set({ status: "loading" });
    try {
      set({ mode: await nativeBridge.getAudioMonitoringMode(), status: "ready" });
    } catch {
      set({ status: "unavailable" });
    }
  },
  async save(mode) {
    if (get().status !== "ready") return false;
    if (mode === get().mode) return true;
    set({ status: "saving" });
    try {
      if (!await nativeBridge.setAudioMonitoringMode(mode)) return false;
      set({ mode });
      return true;
    } catch {
      return false;
    } finally {
      set({ status: "ready" });
    }
  },
}));

export function monitorsAudioInput(mode: AudioMonitoringMode, armed: boolean, monitor: boolean, autoOff = false) {
  return mode !== "direct" && (monitor || (mode === "automatic" && armed && !autoOff));
}

type MonitorTrack = Pick<Track, "type" | "armed" | "monitorEnabled" | "monitorAutoOff" | "linkedVideoOwner">;

export function canToggleInputMonitor(track: MonitorTrack) {
  if (track.linkedVideoOwner) return false;
  if (track.type === "midi") return true;
  if (track.type !== "audio") return false;
  const { mode, status } = useAudioMonitoring.getState();
  return mode !== "direct" && (status === "ready" || (status === "idle" && !nativeBridge.hasNativeBackend()));
}

export function toggledMonitor(track: MonitorTrack) {
  const { mode } = useAudioMonitoring.getState();
  if (track.type === "audio" && track.armed && mode === "automatic") {
    // Both off and on affect the current arm. Re-enabling returns to follow-arm
    // rather than pinning an unnoticed live return after disarming.
    return { monitorEnabled: false, monitorAutoOff: monitorsAudioInput(mode, true, track.monitorEnabled, track.monitorAutoOff) };
  }
  return { monitorEnabled: !track.monitorEnabled, monitorAutoOff: false };
}

import { createStateFieldSelector } from "../utils/stateFieldSelector";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { getProjectEpoch } from "../utils/projectLifetime";
import { ClipLauncherSyncController } from "../services/clipLauncherSync";

/** Synchronization outlives the visible panel, so closing it never fabricates
 * a stop or interrupts an intentionally running performance. */
export function ClipLauncherSync() {
  const [selectClipLauncherSyncInputs] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    document: (state) => state.clipLauncher,
    tracks: (state) => state.tracks,
    loading: (state) => state.isProjectLoading || state.historyBusy,
    retry: (state) => state.launcherRuntime.retry,
  }));

  const { document, tracks, loading, retry } = useDAWStore(useShallow(selectClipLauncherSyncInputs));
  const controller = useRef<ClipLauncherSyncController | null>(null);
  useEffect(() => {
    const instance = new ClipLauncherSyncController(nativeBridge, () => useDAWStore.getState().launcherRuntime, runtime => useDAWStore.setState({ launcherRuntime: runtime }));
    controller.current = instance; const timer = window.setInterval(() => void instance.poll(), 100);
    return () => { window.clearInterval(timer); instance.dispose(); controller.current = null; };
  }, []);
  const epoch = getProjectEpoch();
  useEffect(() => { if (!loading) void controller.current?.update(document, tracks, epoch, retry); }, [document, tracks, loading, epoch, retry]);
  return null;
}

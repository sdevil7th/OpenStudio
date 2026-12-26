import type { StoreApi } from "zustand";
import type { DAWActions, DAWState } from "../useDAWStore";
import { commandManager } from "../commands";
import { customActionProblem, parseCustomActions, type CustomAction } from "../../utils/customActions";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { windowRole } from "../../utils/windowEnvironment";
import { getActiveShortcutContext, type EditShortcutContext } from "../../utils/shortcutContext";

type SetFn = StoreApi<DAWState & DAWActions>["setState"];
type GetFn = StoreApi<DAWState & DAWActions>["getState"];
export const macroActions = (set: SetFn, get: GetFn) => {
  const persist = (customActions: CustomAction[]) => {
    try { localStorage.setItem("openstudio_customActions", JSON.stringify(customActions)); }
    catch { get().showToast("Custom actions could not be saved to preferences.", "error"); return false; }
    set({ customActions }); return true;
  };
  return {
    addCustomAction: (name: string, steps: string[], shortcut?: string) => {
      if (get().customActions.length >= 128) { get().showToast("Custom actions are limited to 128 saved sequences.", "error"); return false; }
      const action = { id: crypto.randomUUID(), name: name.trim(), steps: [...steps], shortcut };
      const problem = customActionProblem(action);
      if (problem) { get().showToast(problem, "error"); return false; }
      return persist([...get().customActions, action]);
    },
    updateCustomAction: (id: string, name: string, steps: string[]) => {
      const old = get().customActions.find(action => action.id === id), problem = customActionProblem({ name, steps });
      if (!old || problem) { if (problem) get().showToast(problem, "error"); return false; }
      return persist(get().customActions.map(action => action.id === id ? { ...action, name: name.trim(), steps: [...steps] } : action));
    },
    removeCustomAction: (id: string) => persist(get().customActions.filter(action => action.id !== id)),
    executeCustomAction: async (id: string, context: EditShortcutContext = getActiveShortcutContext()) => {
      const epoch = getProjectEpoch(), state = get();
      const macro = parseCustomActions(state.customActions).find(action => action.id === id);
      if (windowRole !== "main" || !macro || state.isProjectLoading || commandManager.isBusy()) return false;
      const problem = customActionProblem(macro);
      if (problem) { state.showToast(problem, "error"); return false; }
      if (state.transport.isPlaying || state.transport.isRecording) { state.showToast("Stop playback before running a custom action.", "error"); return false; }
      const selection = { selectedClipId: state.selectedClipId, selectedClipIds: [...state.selectedClipIds],
        selectedTrackId: state.selectedTrackId, selectedTrackIds: [...state.selectedTrackIds], isModified: state.isModified };
      const registry = await import("../actionRegistry");
      if (getProjectEpoch() !== epoch) return false;
      let selectionAfter = selection;
      const success = await commandManager.runBatchAsync({type:"CUSTOM_ACTION",description:macro.name,
        afterUndo: () => set(selection), afterExecute: () => set(selectionAfter), isCurrent: () => epoch === getProjectEpoch() }, async () => {
        for (let index = 0; index < macro.steps.length; ++index) {
          if (epoch !== getProjectEpoch()) throw new Error("The project changed; custom action cancelled.");
          if (get().transport.isPlaying || get().transport.isRecording) throw new Error("Playback started; custom action cancelled.");
          commandManager.withBatchStep(() => {
            const availability = registry.getRegisteredActionAvailability(macro.steps[index], context);
            if (!availability.enabled) throw new Error(`Step ${index + 1}: ${availability.reason}`);
          });
          const result = commandManager.withBatchStep(() => registry.invokeRegisteredAction(macro.steps[index], context));
          if (await result === false || !await commandManager.waitForBatchStep()) throw new Error(`Step ${index + 1} was rejected.`);
        }
      });
      if (success) {
        const current = get();
        selectionAfter = { selectedClipId: current.selectedClipId, selectedClipIds: [...current.selectedClipIds],
          selectedTrackId: current.selectedTrackId, selectedTrackIds: [...current.selectedTrackIds], isModified: current.isModified };
      }
      if (!success && epoch === getProjectEpoch() && !commandManager.getError().includes("Rollback failed")) set(selection);
      return success;
    },
  };
};

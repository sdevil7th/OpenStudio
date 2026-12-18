export interface CustomAction { id: string; name: string; steps: string[]; shortcut?: string }
export const MAX_CUSTOM_ACTION_STEPS = 32;
/** Initial sequences use bounded, undo-aware arrangement edits without dialogs,
 * transport, document replacement, scripts or nested custom actions. */
export const CUSTOM_ACTION_STEP_IDS: ReadonlySet<string> = new Set([
  "edit.duplicateClips", "edit.splitAtCursor", "edit.splitAtSelection",
  "edit.groupClips", "edit.ungroupClips", "edit.muteClips", "edit.muteSelectedClips", "edit.unmuteSelectedClips",
  "edit.nudgeLeft", "edit.nudgeRight", "edit.nudgeLeftFine", "edit.nudgeRightFine", "edit.quantizeToGrid",
]);
export function parseCustomActions(value: unknown): CustomAction[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, 128).flatMap(item => {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !/^[\w-]{1,128}$/.test(item.id) || ids.has(item.id)
      || typeof item.name !== "string" || !item.name.trim() || !Array.isArray(item.steps) || item.steps.length > MAX_CUSTOM_ACTION_STEPS
      || !item.steps.every((step: unknown) => typeof step === "string" && step.length <= 256)) return [];
    ids.add(item.id);
    // Keep unsupported legacy steps visible for repair; never silently execute
    // a changed sequence with those steps removed.
    return [{ id: item.id, name: item.name.trim().slice(0, 80), steps: [...item.steps],
      ...(typeof item.shortcut === "string" && item.shortcut.length <= 80 ? { shortcut: item.shortcut } : {}) }];
  });
}
export function customActionProblem(action: Pick<CustomAction, "name" | "steps">): string {
  if (!action.name.trim() || action.name.trim().length > 80) return "Use a name between 1 and 80 characters.";
  if (!action.steps.length || action.steps.length > MAX_CUSTOM_ACTION_STEPS) return `Choose 1–${MAX_CUSTOM_ACTION_STEPS} steps.`;
  const unsupported = action.steps.find(id => !CUSTOM_ACTION_STEP_IDS.has(id));
  return unsupported ? `Unsupported custom action step: ${unsupported}. Remove or replace it before running.` : "";
}

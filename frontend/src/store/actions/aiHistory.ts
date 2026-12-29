import type { StoreApi } from "zustand";
import type { AudioClip, DAWActions, DAWState, Track } from "../useDAWStore";
import { commandManager } from "../commands";
import { nativeBridge, type WorkRecoveryEntry } from "../../services/NativeBridge";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { isClipEditLocked } from "../../utils/clipEditLock";
import { historyFromJournal, MAX_AI_HISTORY, parseAIHistory, type AIHistoryRecord } from "../../utils/aiHistory";

type Store = DAWState & DAWActions;
type Set = StoreApi<Store>["setState"];
type Get = () => Store;
const blocked = (state: Store) => state.isProjectLoading || state.transport.isRecording || state.projectRestoreError || commandManager.isBusy() || isClipEditLocked(state);

/** Publish data only after native acceptance; history advances after async replay. */
export async function commitGeneratedClip(set: Set, get: Get, options: {
  clip: AudioClip; trackId: string; newTrack?: Track; insertAfterTrackId?: string; description: string; stillValid?: () => boolean;
}) {
  const epoch = getProjectEpoch(), { clip, trackId, newTrack } = options;
  if (blocked(get())) throw new Error("Finish the current edit or recording and unlock items before inserting generated audio.");
  let first = true;
  const current = () => epoch === getProjectEpoch() && !get().isProjectLoading && !get().transport.isRecording && !isClipEditLocked(get())
    && (!first || !options.stillValid || options.stillValid());
  const execute = async () => {
    if (!current()) return false;
    const track = get().tracks.find(track => track.id === trackId);
    if (newTrack ? !!track : !track || track.frozen) return false;
    let created = false, added = false;
    try {
      if (newTrack) {
        const id = await nativeBridge.addTrack(trackId, "audio");
        if (id !== trackId) { if (id && epoch === getProjectEpoch()) await nativeBridge.removeTrack(id); throw new Error("The destination track was not created with its requested identity."); }
        created = true;
      }
      if (!current()) throw new Error("The generation target changed during insertion.");
      added = await nativeBridge.addPlaybackClip(trackId, clip.filePath, clip.startTime, clip.duration, clip.offset, clip.volumeDB, clip.fadeIn, clip.fadeOut, clip.id);
      if (!added) throw new Error("The native engine rejected the generated clip.");
      if (!current() || (!newTrack && !get().tracks.some(track => track.id === trackId))) throw new Error("The generation target changed during insertion.");
      set(state => {
        const tracks = newTrack ? [...state.tracks] : state.tracks.map(track => track.id === trackId ? { ...track, clips: [...track.clips, clip] } : track);
        if (newTrack) { const index = tracks.findIndex(track => track.id === options.insertAfterTrackId); tracks.splice(index < 0 ? tracks.length : index + 1, 0, { ...newTrack, clips: [clip] }); }
        return { tracks, isModified: true };
      });
      first = false;
      return true;
    } catch (error) {
      if (epoch === getProjectEpoch()) {
        const rolledBack = created ? await nativeBridge.removeTrack(trackId) : !added || await nativeBridge.removePlaybackClipById(trackId, clip.id);
        if (!rolledBack) set({ projectRestoreError: "Generated audio insertion could not roll back its native resources. Reopen a saved or recovery project before continuing." });
      }
      throw error;
    }
  };
  const undo = async () => {
    if (epoch !== getProjectEpoch()) return false;
    if (!(await (newTrack ? nativeBridge.removeTrack(trackId) : nativeBridge.removePlaybackClipById(trackId, clip.id)))) return false;
    if (epoch !== getProjectEpoch()) return false;
    set(state => {
      const tracks = newTrack ? state.tracks.filter(track => track.id !== trackId)
        : state.tracks.map(track => track.id === trackId ? { ...track, clips: track.clips.filter(item => item.id !== clip.id) } : track);
      const selectedTrackId = newTrack && state.selectedTrackId === trackId ? tracks[0]?.id ?? null : state.selectedTrackId;
      return { tracks, selectedTrackId, selectedTrackIds: newTrack && state.selectedTrackId === trackId ? (selectedTrackId ? [selectedTrackId] : []) : newTrack ? state.selectedTrackIds.filter(id => id !== trackId) : state.selectedTrackIds,
        selectedClipId: state.selectedClipId === clip.id ? null : state.selectedClipId,
        selectedClipIds: state.selectedClipIds.filter(id => id !== clip.id), isModified: true };
    });
    return true;
  };
  if (!await commandManager.execute({ type: "ADD_AI_AUDIO", description: options.description, timestamp: Date.now(), execute, undo }))
    throw new Error(commandManager.getError() || "The generated clip was not inserted. Its candidate and recovery artifact were retained.");
}

export const aiHistoryActions = (set: Set, get: Get) => ({
  recordAIHistory: (entry: AIHistoryRecord) => {
    if (get().projectPersistentId !== entry.projectId || get().isProjectLoading) return;
    const existing = get().aiGenerationHistory.find(record => record.id === entry.id);
    if (!existing && get().aiGenerationHistory.length >= MAX_AI_HISTORY) throw new Error("AI history is full. Remove old records from this project before generating again.");
    const parsed = parseAIHistory([entry])[0];
    set(state => ({ aiGenerationHistory: existing ? state.aiGenerationHistory.map(record => record.id === entry.id ? { ...parsed, label: record.label, notes: record.notes, favorite: record.favorite } : record)
      : [...state.aiGenerationHistory, parsed], isModified: true }));
  },
  updateAIHistory: (id: string, changes: Partial<AIHistoryRecord>) => {
    const before = get().aiGenerationHistory.find(entry => entry.id === id);
    if (!before || get().isProjectLoading) return;
    const after = parseAIHistory([{ ...before, ...changes, id: before.id, projectId: before.projectId, updatedAt: Date.now() }])[0];
    set(state => ({ aiGenerationHistory: state.aiGenerationHistory.map(entry => entry.id === id ? after : entry), isModified: true }));
  },
  editAIHistory: (id: string, changes: { label?: string; notes?: string; favorite?: boolean }) => {
    const before = get().aiGenerationHistory.find(entry => entry.id === id);
    if (!before || blocked(get())) return false;
    const previous = { label: before.label, notes: before.notes, favorite: before.favorite }, after = { ...previous, ...changes };
    parseAIHistory([{ ...before, ...after }]);
    if (JSON.stringify(previous) === JSON.stringify(after)) return true;
    const apply = (patch: typeof previous) => {
      if (!get().aiGenerationHistory.some(entry => entry.id === id)) return false;
      set(state => ({ aiGenerationHistory: state.aiGenerationHistory.map(entry => entry.id === id ? { ...entry, ...patch } : entry), isModified: true })); return true;
    };
    commandManager.execute({ type: "EDIT_AI_CANDIDATE", description: "Edit AI candidate details", timestamp: Date.now(), execute: () => apply(after), undo: () => apply(previous) });
    return true;
  },
  removeAIHistory: (id: string) => {
    const index = get().aiGenerationHistory.findIndex(entry => entry.id === id), entry = get().aiGenerationHistory[index];
    if (!entry || ["queued", "running"].includes(entry.status) || blocked(get())) return false;
    commandManager.execute({ type: "REMOVE_AI_HISTORY", description: "Remove AI history record (keep audio file)", timestamp: Date.now(),
      execute: () => set(state => ({ aiGenerationHistory: state.aiGenerationHistory.filter(item => item.id !== id), isModified: true })),
      undo: () => {
        if (get().aiGenerationHistory.length >= MAX_AI_HISTORY || get().aiGenerationHistory.some(item => item.id === id)) return false;
        set(state => { const items = [...state.aiGenerationHistory]; items.splice(index, 0, entry); return { aiGenerationHistory: items, isModified: true }; }); return true;
      } });
    return true;
  },
  recoverAIHistory: async () => {
    if (blocked(get())) throw new Error("Finish the current edit or recording before recovering history.");
    const epoch = getProjectEpoch(), projectId = get().projectPersistentId;
    const result = await nativeBridge.workRecovery("historyAI", projectId) as { entries?: WorkRecoveryEntry[]; truncated?: boolean };
    if (epoch !== getProjectEpoch() || blocked(get())) throw new Error("The project changed. Recover its history again.");
    if (!result || !Array.isArray(result.entries)) throw new Error("The native app could not read AI history. Update the app and retry.");
    const recovered = result.entries.map(historyFromJournal).filter((entry): entry is AIHistoryRecord => !!entry && entry.projectId === projectId);
    if (recovered.length !== result.entries.length) get().showToast("Some journal entries were unsupported. Their original journal files were retained.", "info");
    const records = [...get().aiGenerationHistory];
    let added = 0;
    for (const entry of recovered) {
      const index = records.findIndex(item => item.id === entry.id);
      if (index < 0) { if (records.length >= MAX_AI_HISTORY) throw new Error("AI history is full. Remove records before recovering more."); records.push(entry); added++; }
      else if (!records[index].artifact && entry.artifact) records[index] = { ...entry, label: records[index].label, notes: records[index].notes, favorite: records[index].favorite };
    }
    set({ aiGenerationHistory: records, isModified: true });
    if (result.truncated) get().showToast("The journal scan reached its size limit. Previously saved project history was retained.", "info");
    return added;
  },
});

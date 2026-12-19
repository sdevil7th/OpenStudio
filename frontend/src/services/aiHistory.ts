import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { nativeBridge, type WorkRecoveryEntry } from "./NativeBridge";
import { commitGeneratedClip } from "../store/actions/aiHistory";
import { recordedAISeed, type AIHistoryRecord } from "../utils/aiHistory";
import { getProjectEpoch } from "../utils/projectLifetime";
import { isClipEditLocked } from "../utils/clipEditLock";
import { commandManager } from "../store/commands";
import { restartRecoveredAI } from "./workRecovery";

export const historyRecoveryEntry = (record: AIHistoryRecord): WorkRecoveryEntry => ({
  ...record, kind: "ai", outputFile: record.artifact?.filePath,
});
export function regenerateAIHistory(record: AIHistoryRecord, freshSeed: boolean) {
  const previous = recordedAISeed(record.params.seed);
  if (!freshSeed && previous === undefined) throw new Error("This request has no recorded seed. Choose a new-seed alternative.");
  let seed = previous ?? 0;
  if (freshSeed) { seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff; if (seed === previous) seed = (seed + 1) & 0x7fffffff; }
  return restartRecoveredAI({ ...historyRecoveryEntry(record), params: { ...structuredClone(record.params), seed } });
}
export async function insertAIHistory(recordId: string, options: { trackId?: string; takeClipId?: string } = {}) {
  const epoch = getProjectEpoch(), before = useDAWStore.getState();
  const record = before.aiGenerationHistory.find(entry => entry.id === recordId);
  if (!record?.artifact || before.isProjectLoading || before.transport.isRecording || before.projectRestoreError || commandManager.isBusy() || isClipEditLocked(before))
    throw new Error("Select a readable candidate and finish the current edit or recording before inserting.");
  const target = options.trackId ? before.tracks.find(track => track.id === options.trackId) : undefined;
  if (options.trackId && (!target || target.frozen || !["audio", "ai"].includes(target.type))) throw new Error("Choose an editable audio or AI track.");
  const takeTrack = options.takeClipId ? before.tracks.find(track => track.clips.some(clip => clip.id === options.takeClipId)) : undefined;
  const takeTarget = takeTrack?.clips.find(clip => clip.id === options.takeClipId);
  const bank = takeTarget ? [takeTarget] : [];
  let sourceCount = 0;
  while (bank.length && sourceCount < 128) { const source = bank.pop()!; if (source !== takeTarget && source.duration === 0) continue; sourceCount++; bank.push(...(source.takes ?? [])); }
  if (options.takeClipId && (!takeTarget?.filePath || takeTrack?.frozen || takeTarget.compSessionId || isClipEditLocked(before, takeTarget) || sourceCount >= 128))
    throw new Error("Choose an unlocked audio clip outside an active comp, with room for another take.");
  const info = await nativeBridge.importMediaFile(record.artifact.filePath);
  if (!info?.filePath || !Number.isFinite(info.duration) || info.duration <= 0 || !Number.isFinite(info.sampleRate) || info.sampleRate <= 0)
    throw new Error("This candidate is missing or unreadable. Relink it in Project Manager; the history record was retained.");
  const state = useDAWStore.getState();
  const currentTarget = target && state.tracks.find(track => track.id === target.id);
  if (epoch !== getProjectEpoch() || state.isProjectLoading || state.transport.isRecording || state.projectRestoreError || commandManager.isBusy() || isClipEditLocked(state)
    || state.aiGenerationHistory.find(entry => entry.id === recordId)?.artifact?.filePath !== record.artifact.filePath)
    throw new Error("The project or candidate changed during preparation.");
  if (target && (!currentTarget || currentTarget.frozen || !["audio", "ai"].includes(currentTarget.type))) throw new Error("The destination track changed during preparation.");
  const trackId = target?.id ?? takeTrack?.id ?? crypto.randomUUID();
  const track = target ?? takeTrack ?? createDefaultTrack(trackId, `AI · ${record.label}`, "#4cc9f0", "audio", state.tracks);
  const clip: AudioClip = { id: crypto.randomUUID(), recoveryJobId: record.id, name: record.label,
    filePath: info.filePath, duration: takeTarget ? Math.min(takeTarget.duration, info.duration) : info.duration,
    startTime: takeTarget?.startTime ?? Math.max(0, before.transport.currentTime), offset: 0, color: track.color,
    sampleRate: info.sampleRate, sourceLength: info.duration, volumeDB: 0, fadeIn: 0, fadeOut: 0 };
  if (takeTarget) {
    const currentTrack = state.tracks.find(track => track.id === takeTrack!.id), currentClip = currentTrack?.clips.find(clip => clip.id === takeTarget.id);
    if (currentTrack?.frozen || currentClip !== takeTarget || isClipEditLocked(state, currentClip)) throw new Error("The selected take destination changed.");
    const after = { ...takeTarget, takes: [...(takeTarget.takes ?? []), clip] };
    const apply = (value: AudioClip) => useDAWStore.setState(store => ({ tracks: store.tracks.map(track => track.id === takeTrack!.id ? { ...track, clips: track.clips.map(item => item.id === takeTarget.id ? value : item) } : track), isModified: true }));
    await commandManager.execute({ type: "ADD_AI_TAKE", description: "Add AI alternative to clip takes (keep active audio)", timestamp: Date.now(), execute: () => apply(after), undo: () => apply(takeTarget) });
  } else {
    await commitGeneratedClip(useDAWStore.setState, useDAWStore.getState, { clip, trackId, newTrack: target ? undefined : track,
      description: `Insert AI candidate "${record.label}"` });
  }
}

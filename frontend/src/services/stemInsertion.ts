import { recordingInProgress } from "../utils/recordingStop";
import { nativeBridge } from "./NativeBridge";
import { useDAWStore, createDefaultTrack, type AudioClip, type Track } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { getProjectEpoch } from "../utils/projectLifetime";
import { isClipEditLocked } from "../utils/clipEditLock";
import { getClipPlaybackGainEnvelope } from "../utils/clipCrossfades";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { inspectStemFiles, stemSourceProblem } from "./stemJobs";
import { STEM_COLORS, parseStemNames, type StemName, type StemPlacement } from "../utils/stemWorkflow";
type TrackGroup = ReturnType<typeof useDAWStore.getState>["trackGroups"][number];

type Step = { execute: () => Promise<unknown>; undo: () => Promise<unknown> };
const accepted = async (operation: () => Promise<unknown>) => { if (await operation() !== true) throw new Error("The audio engine rejected the stem change."); };
async function nativeTransaction(steps: Step[], valid: () => boolean): Promise<void> {
  const completed: Step[] = [], epoch = getProjectEpoch();
  try {
    for (const step of steps) { if (!valid()) throw new Error("The stem destination changed before publication."); await accepted(step.execute); completed.push(step); }
    if (!valid()) throw new Error("The stem destination changed during publication.");
  } catch (error) {
    if (epoch === getProjectEpoch()) {
      let restored = true;
      for (const step of completed.reverse()) try { await accepted(step.undo); } catch { restored = false; }
      if (!restored) useDAWStore.setState({ projectRestoreError: "Stem publication could not restore all audio bindings. Reopen a saved or recovery project before continuing." });
    }
    throw error;
  }
}
async function addClip(trackId: string, clip: AudioClip): Promise<boolean> {
  if (clip.muted) return true;
  if (!await nativeBridge.addPlaybackClip(trackId, clip.filePath, clip.startTime, clip.duration, clip.offset,
    clip.volumeDB, clip.fadeIn, clip.fadeOut, clip.id, clip.pitchCorrectionSourceFilePath, clip.pitchCorrectionSourceOffset, clip.fadeInShape, clip.fadeOutShape)) return false;
  if (!await nativeBridge.setClipGainEnvelope(trackId, clip.id, getClipPlaybackGainEnvelope(clip))) {
    if (!await nativeBridge.removePlaybackClipById(trackId, clip.id)) useDAWStore.setState({ projectRestoreError: "A stem clip's failed gain publication could not be rolled back." });
    return false;
  }
  return true;
}
const removeClip = (trackId: string, clip: AudioClip) => clip.muted ? Promise.resolve(true) : nativeBridge.removePlaybackClipById(trackId, clip.id);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function blocked(): boolean {
  const s = useDAWStore.getState(); return !!(s.isProjectLoading || recordingInProgress(s) || s.projectRestoreError || commandManager.isBusy());
}
async function createNativeTrack(track: Track): Promise<boolean> {
  const id = await nativeBridge.addTrack(track.id, "audio");
  if (id === track.id) return true;
  if (id && !useDAWStore.getState().tracks.some(t => t.id === id) && !await nativeBridge.removeTrack(id))
    useDAWStore.setState({ projectRestoreError: "A rejected stem track could not be removed from the engine." });
  return false;
}
/** One native-confirmed command for the complete selected set; no partial success. */
export async function insertStemSet(id: string, selected: StemName[], replaceId?: string): Promise<void> {
  if (blocked()) throw new Error("Finish the current edit/recording before inserting stems.");
  const epoch = getProjectEpoch(), s = useDAWStore.getState(), record = s.stemSeparations.find(r => r.id === id);
  if (!record || record.status !== "ready") throw new Error("Choose a completed stem request first.");
  const problem = stemSourceProblem(record); if (problem) throw new Error(problem);
  const names = parseStemNames(selected); if (names.some(n => !record.requested.includes(n))) throw new Error("That stem is not in this result.");
  const files = await inspectStemFiles(record, record.files);
  if (epoch !== getProjectEpoch() || stemSourceProblem(record) || blocked()) throw new Error("The source or project changed during stem preparation.");
  const state = useDAWStore.getState(), sourceTrack = state.tracks.find(t => t.id === record.source.trackId)!;
  if (!same(state.stemSeparations.find(r => r.id === id), record)) throw new Error("The stem request changed during preparation. Retry from its current result.");
  const source = sourceTrack.clips.find(c => c.id === record.source.clipId)!;
  const target = replaceId ? state.stemSeparations.find(r => r.id === replaceId) : undefined;
  if (replaceId === id) throw new Error("Choose a different completed stem result for replacement.");
  if (replaceId && (!target || target.projectId !== record.projectId || target.source.identity !== record.source.identity)) throw new Error("Choose a stem set from the same source interval.");
  const currentClip = (trackId: string, clipId: string) => useDAWStore.getState().tracks.find(t => t.id === trackId)?.clips.find(c => c.id === clipId);
  const mutations: Array<{ trackId: string; before: AudioClip; after: AudioClip }> = [];
  let placements: StemPlacement[], newTracks: Track[] = [], group: TrackGroup | undefined, previousGroup: TrackGroup | undefined;
  const groupId = source.groupId || crypto.randomUUID();
  if (target) {
    placements = names.map(name => {
      const binding = target.placements.find(p => p.name === name), prior = target.files.find(f => f.name === name);
      const track = state.tracks.find(t => t.id === binding?.trackId), clip = track?.clips.find(c => c.id === binding?.clipId);
      if (!binding || !prior || !clip || track?.frozen || isClipEditLocked(state, clip) || clip.filePath !== prior.filePath
        || clip.offset !== record.source.offset || clip.startTime !== record.source.startTime || clip.duration !== record.source.duration
        || clip.pitchSession || clip.pitchCorrectionSourceFilePath || clip.reversed || (clip.playbackRate ?? 1) !== 1 || (clip.pitchSemitones ?? 0) !== 0)
        throw new Error("A destination stem was edited, replaced or removed. Choose its current set or insert new tracks.");
      const file = files.find(f => f.name === name)!;
      mutations.push({ trackId: track!.id, before: clip, after: { ...clip, filePath: file.filePath, sampleRate: file.sampleRate, sourceLength: file.duration, recoveryJobId: record.id } });
      return binding;
    });
  } else {
    if (names.some(name => record.placements.some(p => p.name === name))) throw new Error("One of these stems already has an insertion. Choose uninserted stems or replacement.");
    placements = names.map(name => {
      const track = createDefaultTrack(crypto.randomUUID(), name + " - " + source.name, STEM_COLORS[name]);
      const file = files.find(f => f.name === name)!;
      const clip: AudioClip = { id: crypto.randomUUID(), name, filePath: file.filePath, offset: source.offset, startTime: source.startTime, duration: source.duration,
        volumeDB: source.volumeDB, fadeIn: source.fadeIn, fadeOut: source.fadeOut, fadeInShape: source.fadeInShape, fadeOutShape: source.fadeOutShape,
        color: track.color, sampleRate: file.sampleRate, sourceLength: file.duration, gainEnvelope: getClipPlaybackGainEnvelope(source), groupId, recoveryJobId: record.id };
      newTracks.push({ ...track, clips: [clip] }); return { name, trackId: track.id, clipId: clip.id };
    });
    previousGroup = record.placements.length ? state.trackGroups.find(g => g.memberTrackIds.includes(sourceTrack.id)
      && record.placements.every(p => g.memberTrackIds.includes(p.trackId))) : undefined;
    group = previousGroup ? { ...previousGroup, memberTrackIds: [...previousGroup.memberTrackIds, ...newTracks.map(t => t.id)] }
      : { id: crypto.randomUUID(), name: "Stems: " + source.name, leadTrackId: sourceTrack.id,
        memberTrackIds: [sourceTrack.id, ...newTracks.map(t => t.id)], linkedParams: [] };
    mutations.push({ trackId: sourceTrack.id, before: source, after: { ...source, muted: true, groupId } });
  }
  const beforePlacements = record.placements, afterPlacements = [...record.placements.filter(p => !names.includes(p.name)), ...placements];
  let first = true;
  const replay = async (undo: boolean): Promise<boolean> => {
    if (epoch !== getProjectEpoch() || useDAWStore.getState().isProjectLoading || recordingInProgress(useDAWStore.getState())) return false;
    await useDAWStore.getState().syncClipsWithBackend();
    return runClipGraphTransaction(async () => {
      const current = () => {
        const live = useDAWStore.getState();
        return epoch === getProjectEpoch() && !live.isProjectLoading && !recordingInProgress(live)
          && same(live.stemSeparations.find(r => r.id === id)?.placements, undo ? afterPlacements : beforePlacements)
          && (!first || !stemSourceProblem(record)) && mutations.every(m => {
            const track = live.tracks.find(t => t.id === m.trackId);
            return track && !track.frozen && same(currentClip(m.trackId, m.before.id), undo ? m.after : m.before);
          }) && newTracks.every(t => undo ? live.tracks.some(x => x.id === t.id && !x.frozen && same(x.clips, t.clips) && !x.midiClips.length) : !live.tracks.some(x => x.id === t.id));
      };
      if (!current()) return false;
      const steps: Step[] = [];
      const create = newTracks.map(t => ({ execute: () => createNativeTrack(t), undo: () => nativeBridge.removeTrack(t.id) }));
      const clips = newTracks.map(t => ({ execute: () => addClip(t.id, t.clips[0]), undo: () => removeClip(t.id, t.clips[0]) }));
      const changed = mutations.flatMap(m => [{ execute: () => removeClip(m.trackId, m.before), undo: () => addClip(m.trackId, m.before) },
        { execute: () => addClip(m.trackId, m.after), undo: () => removeClip(m.trackId, m.after) }]);
      steps.push(...create, ...clips, ...changed);
      const operations = undo ? steps.reverse().map(step => ({ execute: step.undo, undo: step.execute })) : steps;
      await nativeTransaction(operations, current);
      useDAWStore.setState(live => {
        let tracks = undo ? live.tracks.filter(t => !newTracks.some(n => n.id === t.id)) : [...live.tracks];
        if (!undo && newTracks.length) tracks.splice(tracks.findIndex(t => t.id === sourceTrack.id) + 1, 0, ...newTracks);
        tracks = tracks.map(t => ({ ...t, clips: t.clips.map(c => { const m = mutations.find(m => m.trackId === t.id && m.before.id === c.id); return m ? (undo ? m.before : m.after) : c; }) }));
        const selectedTrackIds = undo ? live.selectedTrackIds.filter(trackId => tracks.some(t => t.id === trackId)) : placements.map(p => p.trackId);
        const groups = group ? live.trackGroups.filter(g => g.id !== group!.id) : live.trackGroups;
        return { tracks, trackGroups: group ? [...groups, ...(undo ? previousGroup ? [previousGroup] : [] : [group])] : live.trackGroups,
          stemSeparations: live.stemSeparations.map(r => r.id === id ? { ...r, placements: undo ? beforePlacements : afterPlacements } : r),
          selectedTrackIds, selectedTrackId: selectedTrackIds[0] ?? sourceTrack.id,
          selectedClipIds: undo ? [] : placements.map(p => p.clipId), selectedClipId: undo ? null : placements[0]?.clipId ?? null, isModified: true };
      });
      first = false; return true;
    });
  };
  if (!await commandManager.execute({ type: target ? "REPLACE_STEMS" : "INSERT_STEMS", description: (target ? "Replace stems: " : "Insert stems: ") + record.source.name,
    timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) })) throw new Error(commandManager.getError() || "Stem publication was rejected. Results were retained.");
}

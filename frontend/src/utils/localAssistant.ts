import type { DAWState } from "../store/useDAWStore";

export type AssistantAction =
  | { kind: "rename_track"; target: string; name: string }
  | { kind: "rename_clip"; target: string; name: string }
  | { kind: "color_track"; target: string; color: string }
  | { kind: "add_marker"; time: number; name: string }
  | { kind: "add_region"; start: number; end: number; name: string };
export interface AssistantPlan { summary: string; actions: AssistantAction[] }
export interface AssistantSnapshot {
  projectId: string; fingerprint: string; trackIds: string[];
  context: {
    tempo: number; meter: string; cursor: number; selection: { start: number; end: number } | null; allowedTimeEnd: number;
    tracks: { ref: string; name: string; type: string; color: string; clips: { ref: string; name: string; start: number; duration: number }[] }[];
  };
  targets: Record<string, { id: string; trackId: string; name: string; color?: string; locked: boolean }>;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const validName = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= 80 && !/[\u0000-\u001f]/.test(value);
const digest = (text: string) => { let a = 2166136261, b = 5381; for (let i = 0; i < text.length; ++i) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); } return [text.length, a >>> 0, b >>> 0].join(":"); };

/** Explicit scope only. No paths, plugin state, notes, lyrics or audio samples. */
export function captureAssistantContext(state: DAWState, ids?: string[]): AssistantSnapshot {
  const trackIds = ids ?? (state.selectedTrackIds.length ? [...state.selectedTrackIds] : state.selectedTrackId ? [state.selectedTrackId] : []);
  if (!trackIds.length || trackIds.length > 8 || new Set(trackIds).size !== trackIds.length) throw new Error("Select between one and eight tracks for assistant context.");
  const totalClips = state.tracks.filter(track => trackIds.includes(track.id)).reduce((sum, track) => sum + track.clips.length + track.midiClips.length, 0);
  if (totalClips > 16) throw new Error("Choose tracks containing at most 16 clips in total for this initial assistant scope.");
  const targets: AssistantSnapshot["targets"] = {};
  let clipCount = 0;
  const tracks = trackIds.map((id, index) => {
    const track = state.tracks.find(track => track.id === id);
    if (!track) throw new Error("A scoped track is missing.");
    const ref = "T" + (index + 1);
    targets[ref] = { id, trackId: id, name: track.name, color: track.color, locked: !!track.frozen };
    const clips = [...track.clips, ...track.midiClips].sort((a, b) => a.startTime - b.startTime).slice(0, Math.max(0, 16 - clipCount)).map(clip => {
      const clipRef = "C" + (++clipCount);
      targets[clipRef] = { id: clip.id, trackId: id, name: clip.name, color: clip.color, locked: !!clip.locked || !!track.frozen };
      return { ref: clipRef, name: clip.name.slice(0, 80), start: clip.startTime, duration: clip.duration };
    });
    return { ref, name: track.name.slice(0, 80), type: track.type, color: track.color, clips };
  });
  const selection = state.timeSelection ? { start: Math.min(state.timeSelection.start, state.timeSelection.end), end: Math.max(state.timeSelection.start, state.timeSelection.end) } : null;
  const cursor = state.transport.currentTime;
  const allowedTimeEnd = Math.min(86400, Math.max(60, cursor + 60, selection?.end ?? 0, ...tracks.flatMap(track => track.clips.map(clip => clip.start + clip.duration))));
  if (!finite(cursor) || cursor < 0 || cursor > 86400) throw new Error("Assistant timing is limited to the first 24 hours.");
  const context = { tempo: state.transport.tempo, meter: state.timeSignature.numerator + "/" + state.timeSignature.denominator, cursor, selection, allowedTimeEnd, tracks };
  if (new TextEncoder().encode(JSON.stringify(context)).length > 12000) throw new Error("The selected context is too large. Select fewer tracks.");
  if (JSON.stringify(targets).length > 12000) throw new Error("Item metadata exceeds the assistant limit.");
  const fingerprint = digest(JSON.stringify([context, targets,
    state.markers.map(marker => [marker.id, marker.time, marker.name, marker.color]),
    state.regions.map(region => [region.id, region.startTime, region.endTime, region.name, region.color]),
    state.tempoMarkers.map(marker => [marker.id, marker.time, marker.tempo]), state.chordTrack.keyRoot, state.chordTrack.scale,
    state.chordTrack.regions.map(chord => [chord.id, chord.startBeat, chord.lengthBeats, chord.rootNote, chord.quality, chord.inversion])]));
  return { projectId: state.projectPersistentId, fingerprint, trackIds, context, targets };
}
export function assistantSnapshotProblem(state: DAWState, snapshot: AssistantSnapshot): string | null {
  if (state.projectPersistentId !== snapshot.projectId) return "Open the original project before restoring this proposal.";
  try { return captureAssistantContext(state, snapshot.trackIds).fingerprint === snapshot.fingerprint ? null : "The captured arrangement changed. Generate a fresh preview."; }
  catch { return "A scoped track is missing. Generate a fresh preview."; }
}
export function parseAssistantPlan(value: unknown, snapshot: AssistantSnapshot): AssistantPlan {
  if (typeof value === "string") { if (value.length > 16000) throw new Error("Assistant output exceeded its limit."); value = JSON.parse(value); }
  if (!object(value) || Object.keys(value).some(key => !["summary", "actions"].includes(key))
    || typeof value.summary !== "string" || value.summary.length > 1200 || !Array.isArray(value.actions) || value.actions.length > 8) throw new Error("Unsupported assistant plan. Nothing was applied.");
  const seen = new Set<string>();
  const actions: AssistantAction[] = value.actions.map(raw => {
    if (!object(raw) || typeof raw.kind !== "string") throw new Error("Invalid action.");
    const kind = raw.kind;
    const target = typeof raw.target === "string" && Object.prototype.hasOwnProperty.call(snapshot.targets, raw.target) ? snapshot.targets[raw.target] : undefined;
    const allowed = kind === "color_track" ? ["kind", "target", "color"] : kind === "rename_track" || kind === "rename_clip" ? ["kind", "target", "name"]
      : kind === "add_marker" ? ["kind", "time", "name"] : kind === "add_region" ? ["kind", "start", "end", "name"] : [];
    if (!allowed.length || Object.keys(raw).length !== allowed.length || Object.keys(raw).some(key => !allowed.includes(key))) throw new Error("Unsupported assistant action: " + kind);
    if (kind !== "color_track" && !validName(raw.name)) throw new Error("Use names of 1–80 characters without control characters.");
    if (kind === "rename_track" || kind === "rename_clip" || kind === "color_track") {
      if (!target || target.locked || typeof raw.target !== "string" || !(kind === "rename_clip" ? /^C\d+$/ : /^T\d+$/).test(raw.target)) throw new Error("The action targets an unavailable or locked item.");
      const key = kind + ":" + raw.target;
      if (seen.has(key)) throw new Error("Conflicting repeated target actions."); seen.add(key);
      if (kind === "color_track") {
        if (typeof raw.color !== "string" || !/^#[0-9a-f]{6}$/i.test(raw.color) || raw.color.toLowerCase() === target.color?.toLowerCase()) throw new Error("Choose a different six-digit track color.");
        return { kind, target: raw.target, color: raw.color };
      }
      if ((raw.name as string).trim() === target.name) throw new Error("The proposed name is unchanged.");
      return { kind, target: raw.target, name: (raw.name as string).trim() };
    }
    const inTime = (time: unknown): time is number => finite(time) && time >= 0 && time <= snapshot.context.allowedTimeEnd;
    if (kind === "add_marker" && inTime(raw.time)) return { kind, time: raw.time, name: (raw.name as string).trim() };
    if (kind === "add_region" && inTime(raw.start) && inTime(raw.end) && raw.end - raw.start >= .01) return { kind, start: raw.start, end: raw.end, name: (raw.name as string).trim() };
    throw new Error("The action's timing is outside the captured range.");
  });
  return { summary: value.summary, actions };
}
export function describeAssistantAction(action: AssistantAction, snapshot: AssistantSnapshot): string {
  if (action.kind === "add_marker") return "Add marker “" + action.name + "” at " + action.time.toFixed(2) + " s";
  if (action.kind === "add_region") return "Add section “" + action.name + "” at " + action.start.toFixed(2) + "–" + action.end.toFixed(2) + " s";
  const target = snapshot.targets[action.target];
  return action.kind === "color_track" ? "Color track “" + target.name + "” and all its clips: " + target.color + " → " + action.color
    : "Rename " + (action.kind === "rename_track" ? "track" : "clip") + " “" + target.name + "” → “" + action.name + "”";
}

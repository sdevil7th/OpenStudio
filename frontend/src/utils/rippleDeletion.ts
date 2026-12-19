import type { AudioClip, MIDIClip, Track, DAWState } from "../store/useDAWStore";
import type { AutomationClipMove } from "../store/actions/clipEditing";
import { isClipEditLocked } from "./clipEditLock";

type Span = { start: number; end: number; removed: number };

// All comparisons are against the original timeline. A simultaneous band
// take removes one interval, irrespective of selection or track order.
function mergeSpans(spans: Span[]) {
  const merged: Span[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) {
      last.removed += Math.max(0, span.end - last.end);
      last.end = Math.max(last.end, span.end);
    } else {
      span.removed = (last?.removed ?? 0) + (span.end - span.start);
      merged.push(span);
    }
  }
  return merged;
}

function shiftBefore(spans: Span[], start: number) {
  let lo = 0, hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  return lo ? spans[lo - 1].removed : 0;
}

export function planClipDeletion(tracks: Track[], requested: ReadonlySet<string>, mode: DAWState["rippleMode"]) {
  const deletedIds = new Set<string>();
  const moves: AutomationClipMove[] = [];
  const spans = new Map<string, Span[]>();
  const key = (id: string) => mode === "all_tracks" ? "*" : id;
  for (const track of tracks) {
    if (track.frozen || track.linkedVideoOwner) continue;
    for (const items of [track.clips, track.midiClips]) {
      for (const clip of items) {
        if (!requested.has(clip.id) || isClipEditLocked({}, clip)) continue;
        deletedIds.add(clip.id);
        if (mode === "off" || !(clip.duration > 0)) continue;
        const id = key(track.id);
        const list = spans.get(id) ?? [];
        list.push({ start: clip.startTime, end: clip.startTime + clip.duration, removed: 0 });
        spans.set(id, list);
      }
    }
  }
  for (const [id, list] of spans) spans.set(id, mergeSpans(list));
  let touchedAudio = false, touchedMIDI = false;
  const next = tracks.map(track => {
    if (track.frozen || track.linkedVideoOwner) return track;
    const ranges = spans.get(key(track.id));
    function apply<T extends AudioClip | MIDIClip>(items: T[], midi: boolean): T[] {
      const remaining: T[] = [];
      let changed = false;
      for (const clip of items) {
        if (deletedIds.has(clip.id)) {
          changed = true;
          continue;
        }
        const shift = ranges && !isClipEditLocked({}, clip) ? shiftBefore(ranges, clip.startTime) : 0;
        if (!shift) {
          remaining.push(clip);
          continue;
        }
        changed = true;
        const startTime = Math.max(0, clip.startTime - shift);
        remaining.push({ ...clip, startTime });
        moves.push({ clipId: clip.id, sourceTrackId: track.id, targetTrackId: track.id,
          originalStartTime: clip.startTime, newStartTime: startTime, duration: clip.duration });
      }
      if (!changed) return items;
      if (midi) touchedMIDI = true;
      else touchedAudio = true;
      return remaining;
    }
    return { ...track, clips: apply(track.clips, false), midiClips: apply(track.midiClips, true) };
  });
  return { tracks: next, deletedIds, moves, touchedAudio, touchedMIDI };
}

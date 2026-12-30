// Frozen pre-optimization projection oracle. Keep independent of the production visitor.
import type { MIDIClip, MIDIEvent } from "../../store/useDAWStore";
import { parseMIDINotePairs } from "../../utils/midiNotes";

function clipOffset(clip: MIDIClip): number {
  return Math.max(0, clip.offset || 0);
}

function visibleWindow(clip: MIDIClip) {
  const sourceStart = Math.max(0, Number(clip.sourceStart) || 0);
  const loopOffset = Math.max(0, Number(clip.loopOffset) || 0);
  const offset = sourceStart + loopOffset + clipOffset(clip);
  return {
    offset,
    end: offset + Math.max(0, clip.duration || 0),
  };
}

function sourceLoopLength(clip: MIDIClip, pairs?: ReturnType<typeof parseMIDINotePairs>): number | null {
  if (clip.loopEnabled === false) return null;
  const loopLength = resolveMIDIClipSourceLoopLength(clip, pairs);
  return loopLength > 0 && loopLength < Math.max(0, clip.duration || 0) - 0.000001
    ? loopLength
    : null;
}

function resolveMIDIClipSourceLoopLength(clip: MIDIClip, pairs?: ReturnType<typeof parseMIDINotePairs>): number {
  const sourceLength = Number(clip.sourceLength);
  if (Number.isFinite(sourceLength) && sourceLength > 0) return sourceLength;

  const explicit = Number(clip.loopLength);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;

  const duration = Math.max(0, clip.duration || 0);
  let contentEnd = 0;
  for (const pair of pairs ?? parseMIDINotePairs(clip.events || [], clip.id)) {
    contentEnd = Math.max(contentEnd, pair.startTime + pair.duration);
  }
  for (const event of clip.events || []) {
    if (event.timestamp !== undefined) contentEnd = Math.max(contentEnd, event.timestamp);
  }
  for (const event of clip.ccEvents || []) {
    if (event.time !== undefined) contentEnd = Math.max(contentEnd, event.time);
  }

  if (contentEnd > 0 && duration > contentEnd + 0.000001) {
    return contentEnd;
  }

  return Math.max(0.01, duration || contentEnd || 4);
}

function loopRangeStart(visibleStart: number, sourceEnd: number, loopLength: number) {
  if (loopLength <= 0) return 0;
  return Math.floor((visibleStart - sourceEnd) / loopLength);
}

function loopRangeEnd(visibleEnd: number, sourceStart: number, loopLength: number) {
  if (loopLength <= 0) return 0;
  return Math.ceil((visibleEnd - sourceStart) / loopLength);
}

function loopPointRangeStart(visibleStart: number, sourceTime: number, loopLength: number) {
  if (loopLength <= 0) return 0;
  const firstLoop = Math.ceil((visibleStart - sourceTime) / loopLength);
  return sourceTime >= loopLength - 0.000001 && firstLoop < 0 ? 0 : firstLoop;
}

function clampMIDIVelocity(velocity: number) {
  return Math.max(1, Math.min(127, Math.round(velocity)));
}

function clampMIDIReleaseVelocity(velocity: number) {
  return Math.max(0, Math.min(127, Math.round(velocity)));
}

function normalizeProbability(event: Pick<MIDIEvent, "probability" | "chance"> | { probability?: number; chance?: number }) {
  const raw = event.probability ?? event.chance;
  if (raw === undefined || raw === null) return 1;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return 1;
  return Math.max(0, Math.min(1, numeric > 1 ? numeric / 100 : numeric));
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function stableUnitRandom(seed: string): number {
  return stableHash(seed) / 0xffffffff;
}

function shouldRenderEvent(event: Pick<MIDIEvent, "probability" | "chance" | "playCount"> | { probability?: number; chance?: number; playCount?: number }, seed: string, loopIndex: number) {
  const playCount = Number(event.playCount);
  if (Number.isFinite(playCount) && playCount > 0 && loopIndex >= Math.round(playCount)) return false;
  const probability = normalizeProbability(event);
  if (probability >= 1) return true;
  if (probability <= 0) return false;
  return stableUnitRandom(seed) <= probability;
}

function applyVelocityVariance(velocity: number, event: MIDIEvent, seed: string) {
  const amount = Math.max(0, Math.abs(Number(event.velocityVariance) || 0));
  if (amount <= 0) return clampMIDIVelocity(velocity);
  const delta = Math.round((stableUnitRandom(seed) * 2 - 1) * amount);
  return clampMIDIVelocity(velocity + delta);
}

export function referenceVisibleMIDIEventsForClip(clip: MIDIClip, options: { includeMuted?: boolean; preserveNoteIdentity?: boolean } = {}): MIDIEvent[] {
  const { offset, end } = visibleWindow(clip);
  const duration = Math.max(0, clip.duration || 0);
  // Inferred loops need the same note pairs as visible event projection. Share
  // that analysis within this call without retaining another document cache.
  const pairs = parseMIDINotePairs(clip.events || [], clip.id);
  const loopLength = sourceLoopLength(clip, pairs);
  const events: MIDIEvent[] = [];
  const consumed = new Set<number>();
  const sourceOrder = new WeakMap<MIDIEvent, number>();
  const pushEvent = (event: MIDIEvent, order: number) => { sourceOrder.set(event, order); events.push(event); };

  for (const pair of pairs) {
    consumed.add(pair.onIndex);
    consumed.add(pair.offIndex);
    const pairStart = pair.startTime;
    const pairEnd = pair.startTime + pair.duration;
    if (pair.muted && !options.includeMuted) continue;

    const firstLoop = loopLength ? loopRangeStart(offset, pairEnd, loopLength) : 0;
    const lastLoop = loopLength ? loopRangeEnd(end, pairStart, loopLength) : 0;

    for (let loopIndex = firstLoop; loopIndex <= lastLoop; loopIndex += 1) {
      const loopOffset = loopLength ? loopIndex * loopLength : 0;
      const renderedStart = pairStart + loopOffset;
      const renderedEnd = pairEnd + loopOffset;
      if (renderedEnd <= offset || renderedStart >= end) continue;
      const visibleLoopIndex = loopLength ? Math.max(0, loopIndex) : 0;
      const seed = `${clip.id}:note:${pair.startTime}:${pair.noteNumber}:${pair.channel ?? ""}:${visibleLoopIndex}`;
      if (!shouldRenderEvent(pair.noteOn, seed, visibleLoopIndex)) continue;

      const start = Math.max(0, renderedStart - offset);
      const noteEnd = Math.min(duration, renderedEnd - offset);
      if (noteEnd <= start) continue;
      const velocity = applyVelocityVariance(pair.velocity, pair.noteOn, seed);
      // Namespace each source pair and loop occurrence before flattening clips.
      // Derive from source indices rather than recursively extending prior IDs.
      const identity = options.preserveNoteIdentity || pair.noteOn.notePairId !== undefined
        ? { notePairId: JSON.stringify([clip.id, pair.onIndex, loopIndex]) } : {};
      const releaseVelocity = clampMIDIReleaseVelocity(
        pair.releaseVelocity ?? pair.noteOff.releaseVelocity ?? pair.noteOff.velocity ?? 0,
      );

      const noteOffEvent: MIDIEvent = {
          ...pair.noteOff,
          ...identity,
          timestamp: noteEnd,
          type: "noteOff",
          note: pair.noteNumber,
          channel: pair.channel,
          velocity: releaseVelocity,
          muted: pair.muted,
        };
      if (pair.releaseVelocity !== undefined || pair.noteOff.releaseVelocity !== undefined) {
        noteOffEvent.releaseVelocity = releaseVelocity;
      }

      pushEvent(
        {
          ...pair.noteOn,
          ...identity,
          timestamp: start,
          type: "noteOn",
          note: pair.noteNumber,
          channel: pair.channel,
          velocity,
          muted: pair.muted,
        },
        pair.onIndex,
      );
      pushEvent(noteOffEvent, pair.offIndex);
    }
  }

  for (let index = 0; index < (clip.events || []).length; index += 1) {
    const event = clip.events[index];
    if (consumed.has(index) || (event.muted && !options.includeMuted)) continue;
    const eventTime = Number(event.timestamp);
    if (!Number.isFinite(eventTime)) continue;

    const firstLoop = loopLength ? loopPointRangeStart(offset, eventTime, loopLength) : 0;
    const lastLoop = loopLength ? loopRangeEnd(end, eventTime, loopLength) : 0;
    for (let loopIndex = firstLoop; loopIndex <= lastLoop; loopIndex += 1) {
      const renderedTime = eventTime + (loopLength ? loopIndex * loopLength : 0);
      if (renderedTime < offset || renderedTime >= end) continue;
      const visibleLoopIndex = loopLength ? Math.max(0, loopIndex) : 0;
      const seed = `${clip.id}:${event.type}:${eventTime}:${event.note ?? ""}:${event.controller ?? ""}:${visibleLoopIndex}`;
      if (!shouldRenderEvent(event, seed, visibleLoopIndex)) continue;
      pushEvent({ ...event, timestamp: Math.max(0, renderedTime - offset) }, index);
    }
  }

  return events.sort((a, b) => a.timestamp - b.timestamp || (sourceOrder.get(a) ?? 0) - (sourceOrder.get(b) ?? 0));
}

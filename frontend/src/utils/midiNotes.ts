import type { MIDIEvent } from "../store/useDAWStore";

export const MIDI_NOTE_MIN_DURATION = 0.01;

export interface MIDINotePair {
  id: string;
  onIndex: number;
  offIndex: number;
  noteOn: MIDIEvent;
  noteOff: MIDIEvent;
  noteNumber: number;
  channel?: number;
  velocity: number;
  releaseVelocity?: number;
  startTime: number;
  duration: number;
  pitchBend?: number;
  pressure?: number;
  slide?: number;
  probability?: number;
  chance?: number;
  playCount?: number;
  velocityVariance?: number;
  centOffset?: number;
  muted?: boolean;
}

export interface MIDINoteClipboardItem {
  notePairId?: string;
  noteNumber: number;
  channel?: number;
  startTime: number;
  duration: number;
  velocity: number;
  releaseVelocity?: number;
  pitchBend?: number;
  pressure?: number;
  slide?: number;
  probability?: number;
  chance?: number;
  playCount?: number;
  velocityVariance?: number;
  centOffset?: number;
  muted?: boolean;
}

export type NoteMetadataLaneType = "noteOffVelocity" | "chance" | "velocityVariance";

export type NoteMetadataEditablePair = Pick<
  MIDINotePair,
  "noteOff" | "noteNumber" | "releaseVelocity" | "channel" | "startTime" | "duration" | "probability" | "chance" | "velocityVariance"
>;

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function cloneMIDIEvents(events: MIDIEvent[] = []): MIDIEvent[] {
  return events.map((event) => ({ ...event }));
}

export function sortMIDIEvents(events: MIDIEvent[]): MIDIEvent[] {
  return cloneMIDIEvents(events).sort((a, b) => {
    // Equal-time RPN/expression/note order is meaningful; modern JS sort is stable.
    return a.timestamp - b.timestamp;
  });
}

export function clampMIDINote(note: number): number {
  return Math.max(0, Math.min(127, Math.round(note)));
}

export function clampMIDIVelocity(velocity: number): number {
  return Math.max(1, Math.min(127, Math.round(velocity)));
}

export function noteIdFor(clipId: string, timestamp: number, note: number, pairId?: string): string {
  return `${clipId}${pairId ? `:pair=${encodeURIComponent(pairId)}` : ""}:${timestamp.toFixed(6)}:${note}`;
}

export function parseNoteIdentity(noteId: string): { timestamp: number; note: number } | null {
  const parts = String(noteId).split(":");
  const note = Number.parseInt(parts[parts.length - 1], 10);
  const timestamp = Number.parseFloat(parts[parts.length - 2]);
  return Number.isFinite(timestamp) && Number.isFinite(note)
    ? { timestamp, note }
    : null;
}

export function noteIdentityMatches(
  noteId: string,
  timestamp: number,
  note: number,
): boolean {
  if (noteId.includes(":pair=")) return false; // Explicit identities require an exact match.
  const parsed = parseNoteIdentity(noteId);
  return !!parsed && Math.abs(parsed.timestamp - timestamp) < 0.001 && parsed.note === note;
}

export function noteMetadataLaneName(type: NoteMetadataLaneType): string {
  if (type === "noteOffVelocity") return "note-off velocity";
  if (type === "chance") return "chance";
  return "velocity variance";
}

export function noteMetadataLaneMax(type: NoteMetadataLaneType): number {
  return type === "chance" ? 100 : 127;
}

export function noteMetadataValueForPair(
  pair: NoteMetadataEditablePair,
  type: NoteMetadataLaneType,
): number {
  if (type === "noteOffVelocity") {
    return clampNumber(Math.round(pair.releaseVelocity ?? pair.noteOff.releaseVelocity ?? pair.noteOff.velocity ?? 0), 0, 127);
  }
  if (type === "chance") {
    const raw = pair.probability ?? pair.chance ?? 1;
    return clampNumber(Math.round((raw > 1 ? raw / 100 : raw) * 100), 0, 100);
  }
  return clampNumber(Math.round(pair.velocityVariance ?? 0), 0, 127);
}

export function applyNoteMetadataValueToEvents(
  events: MIDIEvent[],
  pair: NoteMetadataEditablePair,
  type: NoteMetadataLaneType,
  value: number,
): MIDIEvent[] {
  const noteChannel = pair.channel ?? 1;
  const noteOffTime = pair.startTime + pair.duration;
  return events.map((event) => {
    const sameNote = event.note === pair.noteNumber && (event.channel ?? 1) === noteChannel;
    if (!sameNote || event.notePairId !== pair.noteOff.notePairId) return event;

    if (
      type === "noteOffVelocity"
      && event.type === "noteOff"
      && Math.abs(event.timestamp - noteOffTime) < 0.000001
    ) {
      const releaseVelocity = clampNumber(Math.round(value), 0, 127);
      return { ...event, velocity: releaseVelocity, releaseVelocity };
    }

    if (
      type === "chance"
      && event.type === "noteOn"
      && Math.abs(event.timestamp - pair.startTime) < 0.000001
    ) {
      const nextEvent: MIDIEvent = { ...event, probability: clampNumber(value / 100, 0, 1) };
      delete nextEvent.chance;
      return nextEvent;
    }

    if (
      type === "velocityVariance"
      && event.type === "noteOn"
      && Math.abs(event.timestamp - pair.startTime) < 0.000001
    ) {
      return { ...event, velocityVariance: clampNumber(Math.round(value), 0, 127) };
    }

    return event;
  });
}

/** Matched release index at each onset, -2 at consumed releases, -1 otherwise.
 * Shared by editing and drawing without constructing editor metadata or IDs. */
export function matchMIDINotePairs(events: MIDIEvent[] = []): Int32Array {
  const matches = new Int32Array(events.length).fill(-1);
  // Onsets retain source order, even for unsorted/imported clips. Each onset
  // consumes the earliest compatible release strictly after it, with source
  // index breaking equal-time ties. Index releases once instead of scanning
  // every event for every note when a long MIDI clip first enters the viewport.
  type ReleaseQueue = { indices: number[]; offset: number };
  const releases = new Map<string | number, Map<number | undefined, ReleaseQueue>>();
  // Explicit pairs must never consume a different note's release. Legacy clips
  // keep their original earliest-release interpretation within the untagged set.
  // Untagged notes need no temporary tuple or JSON string. Tagged identities
  // occupy a separate key type, preserving their previous collision rules.
  const releaseKey = (event: MIDIEvent) => event.notePairId == null
    ? event.note! : JSON.stringify([event.note, event.notePairId]);
  const indexed = events.every(event => Number.isFinite(event.timestamp)
    && (event.note === undefined || Number.isFinite(event.note))
    && (event.channel == null || Number.isFinite(event.channel)));
  const usedNoteOffs = indexed ? undefined : new Set<number>();
  let links = new Int32Array(0);
  if (indexed) {
    events.forEach((event, index) => {
      if (event.type !== "noteOff" || event.note === undefined) return;
      const key = releaseKey(event);
      let channels = releases.get(key);
      if (!channels) releases.set(key, channels = new Map());
      const channel = event.channel ?? undefined;
      let queue = channels.get(channel);
      if (!queue) channels.set(channel, queue = { indices: [], offset: 0 });
      queue.indices.push(index);
    });
    let linkCount = 0;
    const order = (a: number, b: number) => events[a].timestamp - events[b].timestamp || a - b;
    for (const channels of releases.values()) for (const queue of channels.values()) {
      queue.indices.sort(order);
      queue.offset = linkCount; linkCount += queue.indices.length + 1;
    }
    // One packed successor table replaces a separate boxed array per queue.
    links = new Int32Array(linkCount);
    for (let index = 0; index < linkCount; index++) links[index] = index;
  }
  const available = (queue: ReleaseQueue, position: number): number => {
    position += queue.offset;
    let next = position;
    while (links[next] !== next) next = links[next];
    while (position !== next) {
      const previous = links[position];
      links[position] = next;
      position = previous;
    }
    return next - queue.offset;
  };

  let offIndex = -1, onTime = 0, selectedPosition = -1;
  let selectedQueue: ReleaseQueue | undefined;
  const consider = (queue: ReleaseQueue | undefined) => {
    if (!queue) return;
    let low = 0, high = queue.indices.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (events[queue.indices[middle]].timestamp <= onTime) low = middle + 1;
      else high = middle;
    }
    const position = available(queue, low);
    if (position === queue.indices.length) return;
    const index = queue.indices[position];
    if (offIndex < 0 || events[index].timestamp < events[offIndex].timestamp
      || (events[index].timestamp === events[offIndex].timestamp && index < offIndex)) {
      offIndex = index; selectedQueue = queue; selectedPosition = position;
    }
  };

  for (let onIndex = 0; onIndex < events.length; onIndex += 1) {
    const noteOn = events[onIndex];
    if (noteOn.type !== "noteOn" || noteOn.note === undefined) continue;

    offIndex = -1;
    if (indexed) {
      const channels = releases.get(releaseKey(noteOn));
      onTime = noteOn.timestamp; selectedPosition = -1;
      const channel = noteOn.channel ?? undefined;
      if (channel === undefined) {
        // Legacy clips without a channel can pair with any channel's release.
        if (channels) for (const queue of channels.values()) consider(queue);
      } else {
        consider(channels?.get(channel));
        consider(channels?.get(undefined));
      }
      // Only a match from this onset may consume the reused selection scratch.
      if (offIndex >= 0 && selectedQueue) links[selectedQueue.offset + selectedPosition] = selectedQueue.offset + available(selectedQueue, selectedPosition + 1);
    } else for (let index = 0; index < events.length; index += 1) {
      const candidate = events[index];
      if (
        usedNoteOffs!.has(index) ||
        candidate.type !== "noteOff" ||
        candidate.note !== noteOn.note ||
        candidate.notePairId !== noteOn.notePairId ||
        (candidate.channel ?? noteOn.channel ?? 1) !== (noteOn.channel ?? candidate.channel ?? 1) ||
        candidate.timestamp <= noteOn.timestamp
      ) {
        continue;
      }

      if (offIndex === -1 || candidate.timestamp < events[offIndex].timestamp) {
        offIndex = index;
      }
    }

    if (offIndex === -1) continue;
    if (!indexed) usedNoteOffs!.add(offIndex);

    matches[onIndex] = offIndex;
    matches[offIndex] = -2;
  }
  return matches;
}

export function parseMIDINotePairs(events: MIDIEvent[] = [], clipId = ""): MIDINotePair[] {
  const matches = matchMIDINotePairs(events);
  const pairs: MIDINotePair[] = [];
  for (let onIndex = 0; onIndex < matches.length; onIndex++) {
    const offIndex = matches[onIndex];
    if (offIndex < 0) continue;
    const noteOn = events[onIndex];
    const noteOff = events[offIndex];
    pairs.push({
      id: noteIdFor(clipId, noteOn.timestamp, noteOn.note!, noteOn.notePairId),
      onIndex,
      offIndex,
      noteOn,
      noteOff,
      noteNumber: noteOn.note!,
      channel: noteOn.channel ?? noteOff.channel,
      velocity: noteOn.velocity || 80,
      releaseVelocity: noteOff.releaseVelocity ?? ((noteOff.velocity ?? 0) > 0 ? noteOff.velocity : undefined),
      startTime: noteOn.timestamp,
      duration: Math.max(MIDI_NOTE_MIN_DURATION, noteOff.timestamp - noteOn.timestamp),
      pitchBend: noteOn.pitchBend,
      pressure: noteOn.pressure,
      slide: noteOn.slide,
      probability: noteOn.probability,
      chance: noteOn.chance,
      playCount: noteOn.playCount,
      velocityVariance: noteOn.velocityVariance,
      centOffset: noteOn.centOffset,
      muted: Boolean(noteOn.muted || noteOff.muted),
    });
  }

  return pairs;
}

export function buildGluedSelectedMIDINotes(
  clipId: string,
  events: readonly MIDIEvent[],
  selectedNoteIds: readonly string[],
): { events: MIDIEvent[]; selectedNoteIds: string[] } | null {
  if (selectedNoteIds.length < 2) return null;
  const selected = new Set(selectedNoteIds);
  const groups = new Map<string, MIDINotePair[]>();
  parseMIDINotePairs([...events], clipId).forEach((pair) => {
    if (!selected.has(pair.id)) return;
    const key = `${pair.noteNumber}:${pair.channel ?? 1}`;
    groups.set(key, [...(groups.get(key) || []), pair]);
  });

  const consumedIndexes = new Set<number>();
  const additions: MIDIEvent[] = [];
  const nextIds: string[] = [];
  groups.forEach((group) => {
    if (group.length < 2) return;
    const sortedGroup = [...group].sort((left, right) => left.startTime - right.startTime);
    sortedGroup.forEach((pair) => {
      consumedIndexes.add(pair.onIndex);
      consumedIndexes.add(pair.offIndex);
    });
    const first = sortedGroup[0];
    const last = sortedGroup[sortedGroup.length - 1];
    const startTime = first.startTime;
    const endTime = Math.max(...sortedGroup.map((pair) => pair.startTime + pair.duration));
    const releaseVelocity = last.releaseVelocity
      ?? last.noteOff.releaseVelocity
      ?? last.noteOff.velocity
      ?? 0;
    additions.push(
      { ...first.noteOn, timestamp: startTime },
      {
        ...last.noteOff,
        notePairId: first.noteOn.notePairId,
        timestamp: endTime,
        note: first.noteNumber,
        channel: first.channel ?? 1,
        velocity: releaseVelocity,
        releaseVelocity,
      },
    );
    nextIds.push(noteIdFor(clipId, startTime, first.noteNumber, first.noteOn.notePairId));
  });

  if (additions.length === 0) return null;
  return {
    events: sortMIDIEvents([
      ...events.filter((_event, index) => !consumedIndexes.has(index)),
      ...additions,
    ]),
    selectedNoteIds: nextIds,
  };
}

export function rebuildMIDIEventsForNotes(
  events: MIDIEvent[],
  clipId: string,
  noteIds: string[],
  transform: (pair: MIDINotePair) => Partial<MIDINotePair> | null,
): { events: MIDIEvent[]; nextIds: string[]; auditionPair?: MIDINotePair } {
  const consumed = new Set<number>();
  const additions: MIDIEvent[] = [];
  const nextIds: string[] = [];
  let auditionPair: MIDINotePair | undefined;

  for (const pair of parseMIDINotePairs(events, clipId)) {
    const selected = noteIds.some((id) =>
      id === pair.id || noteIdentityMatches(id, pair.startTime, pair.noteNumber),
    );
    if (!selected) continue;

    consumed.add(pair.onIndex);
    consumed.add(pair.offIndex);

    const transformed = transform(pair);
    if (!transformed) continue;

    const nextStart = Math.max(0, transformed.startTime ?? pair.startTime);
    const nextDuration = Math.max(
      MIDI_NOTE_MIN_DURATION,
      transformed.duration ?? pair.duration,
    );
    const nextNote = clampMIDINote(transformed.noteNumber ?? pair.noteNumber);
    const nextVelocity = clampMIDIVelocity(transformed.velocity ?? pair.velocity);
    const nextReleaseVelocity = clampNumber(
      Math.round(transformed.releaseVelocity ?? pair.releaseVelocity ?? pair.noteOff.velocity ?? 0),
      0,
      127,
    );
    const nextMuted = transformed.muted ?? pair.muted;
    const nextChannel = transformed.channel ?? pair.channel;

    const noteOff: MIDIEvent = {
      ...pair.noteOff,
      timestamp: nextStart + nextDuration,
      type: "noteOff",
      note: nextNote,
      channel: nextChannel,
      velocity: nextReleaseVelocity,
      muted: nextMuted,
    };
    if (
      transformed.releaseVelocity !== undefined
      || pair.releaseVelocity !== undefined
      || pair.noteOff.releaseVelocity !== undefined
    ) {
      noteOff.releaseVelocity = nextReleaseVelocity;
    }

    const noteOn: MIDIEvent = {
      ...pair.noteOn,
      timestamp: nextStart,
      type: "noteOn",
      note: nextNote,
      channel: nextChannel,
      velocity: nextVelocity,
      pitchBend: transformed.pitchBend ?? pair.pitchBend,
      pressure: transformed.pressure ?? pair.pressure,
      slide: transformed.slide ?? pair.slide,
      probability: transformed.probability ?? pair.probability,
      chance: transformed.chance ?? pair.chance,
      playCount: transformed.playCount ?? pair.playCount,
      velocityVariance: transformed.velocityVariance ?? pair.velocityVariance,
      centOffset: transformed.centOffset ?? pair.centOffset,
      muted: nextMuted,
    };

    additions.push(noteOn, noteOff);
    const nextId = noteIdFor(clipId, nextStart, nextNote, pair.noteOn.notePairId);
    nextIds.push(nextId);
    auditionPair ||= {
      ...pair,
      ...transformed,
      id: nextId,
      onIndex: -1,
      offIndex: -1,
      noteOn,
      noteOff,
      noteNumber: nextNote,
      channel: nextChannel,
      velocity: nextVelocity,
      releaseVelocity: nextReleaseVelocity,
      startTime: nextStart,
      duration: nextDuration,
      muted: nextMuted,
    };
  }

  return {
    events: sortMIDIEvents([...events.filter((_, index) => !consumed.has(index)), ...additions]),
    nextIds,
    auditionPair,
  };
}

export function clipboardItemsFromPairs(pairs: MIDINotePair[]): MIDINoteClipboardItem[] {
  if (pairs.length === 0) return [];
  const earliest = Math.min(...pairs.map((pair) => pair.startTime));
  return pairs.map((pair) => ({
    ...(pair.noteOn.notePairId ? { notePairId: pair.noteOn.notePairId } : {}),
    noteNumber: pair.noteNumber,
    channel: pair.channel,
    startTime: pair.startTime - earliest,
    duration: pair.duration,
    velocity: pair.velocity,
    releaseVelocity: pair.releaseVelocity,
    pitchBend: pair.pitchBend,
    pressure: pair.pressure,
    slide: pair.slide,
    probability: pair.probability,
    chance: pair.chance,
    playCount: pair.playCount,
    velocityVariance: pair.velocityVariance,
    centOffset: pair.centOffset,
    muted: pair.muted,
  }));
}

export function eventsFromClipboardItems(
  clipId: string,
  items: MIDINoteClipboardItem[],
  pasteTime: number,
  clipDuration: number,
): { events: MIDIEvent[]; ids: string[] } {
  const events: MIDIEvent[] = [];
  const ids: string[] = [];

  for (const item of items) {
    const identity = item.notePairId ? { notePairId: crypto.randomUUID() } : {};
    const start = Math.max(0, Math.min(clipDuration - MIDI_NOTE_MIN_DURATION, pasteTime + item.startTime));
    const duration = Math.max(
      MIDI_NOTE_MIN_DURATION,
      Math.min(item.duration, Math.max(MIDI_NOTE_MIN_DURATION, clipDuration - start)),
    );
    const note = clampMIDINote(item.noteNumber);
    const velocity = clampMIDIVelocity(item.velocity);
    const noteOff: MIDIEvent = {
      ...identity,
      timestamp: start + duration,
      type: "noteOff",
      note,
      channel: item.channel,
      velocity: item.releaseVelocity ?? 0,
      muted: item.muted,
    };
    if (item.releaseVelocity !== undefined) noteOff.releaseVelocity = item.releaseVelocity;

    events.push(
      {
        ...identity,
        timestamp: start,
        type: "noteOn",
        note,
        channel: item.channel,
        velocity,
        pitchBend: item.pitchBend,
        pressure: item.pressure,
        slide: item.slide,
        probability: item.probability,
        chance: item.chance,
        playCount: item.playCount,
        velocityVariance: item.velocityVariance,
        centOffset: item.centOffset,
        muted: item.muted,
      },
      noteOff,
    );
    ids.push(noteIdFor(clipId, start, note, identity.notePairId));
  }

  return { events: sortMIDIEvents(events), ids };
}

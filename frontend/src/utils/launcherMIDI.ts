import type { MIDIClip, MIDIEvent, MIDITrackEffect, Track } from "../store/useDAWStore";
import type { LauncherCapture, LauncherSlot } from "./clipLauncher";
import { musicalWarpClock } from "./audioWarp";
import { applyMIDITrackEffects, getMIDIClipSourceLoopLength, getVisibleMIDICCEventsForClip, getVisibleMIDIEventsForClip } from "./midiClipSerialization";
import { matchMIDINotePairs } from "./midiNotes";

const finite = (n: unknown, low: number, high: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= low && n <= high;
const integer = (n: unknown, low: number, high: number) => finite(n, low, high) && Number.isInteger(n);
export function validateLauncherMIDI(value: Record<string, unknown>): LauncherSlot {
  const length = value.lengthBeats, clip = value.clip as LauncherSlot["clip"], source = value.midiSource as MIDIClip;
  if (typeof value.id !== "string" || !value.id || value.id.length > 128 || !["loop", "oneShot"].includes(String(value.mode)) || value.follow !== "none"
    || !finite(length, .000001, 65536) || !clip || typeof clip.name !== "string" || !clip.name.trim() || clip.name.length > 256 || clip.filePath !== ""
    || !finite(clip.duration, .01, 14400) || !source || !Array.isArray(source.events) || source.events.length > 8192 || (source.ccEvents?.length ?? 0) > 8192
    || !Array.isArray(value.beatEvents) || value.beatEvents.length > 8192) throw new Error("MIDI slots need a bounded snapshot, loop/one-shot mode and no follow action.");
  let previous = -65537;
  for (const raw of value.beatEvents) {
    const e = raw as MIDIEvent;
    if (!e || !finite(e.timestamp, -65536, length) || e.timestamp < previous || !integer(e.channel, 1, 16)) throw new Error("Invalid MIDI slot event position/channel.");
    previous = e.timestamp;
    if (e.type === "noteOn" || e.type === "noteOff" || e.type === "polyPressure") {
      if (!integer(e.note, 0, 127) || !integer(e.type === "polyPressure" ? e.value : e.type === "noteOff" ? e.releaseVelocity ?? e.velocity : e.velocity, 0, 127)
        || e.type === "noteOn" && e.timestamp >= length) throw new Error("Invalid MIDI slot note/pressure.");
    } else if (e.type === "cc") { if (!integer(e.controller, 0, 127) || !integer(e.value, 0, 127)) throw new Error("Invalid MIDI slot controller."); }
    else if (e.type === "pitchBend") { if (!integer(e.value, 0, 16383)) throw new Error("Invalid MIDI slot pitch wheel."); }
    else if (e.type === "programChange" || e.type === "channelPressure") { if (!integer(e.value, 0, 127)) throw new Error("Invalid MIDI slot channel message."); }
    else throw new Error("Unsupported MIDI slot event.");
  }
  return structuredClone(value) as unknown as LauncherSlot;
}
export function launcherMIDISnapshot(source: MIDIClip, clock: ReturnType<typeof musicalWarpClock>, effects: MIDITrackEffect[] = []): LauncherSlot {
  const offset = (source.sourceStart ?? 0) + (source.loopOffset ?? 0) + (source.offset ?? 0), end = offset + source.duration;
  const rawCount = source.events.length + (source.ccEvents?.length ?? 0), loop = getMIDIClipSourceLoopLength(source);
  const cycles = source.loopEnabled === false ? 1 : Math.ceil(end / Math.max(.000001, loop)) + 1;
  if (!finite(offset, 0, 1e9) || !finite(source.duration, .01, 14400) || rawCount > 8192 || cycles * rawCount > 8192)
    throw new Error("Materialise a shorter MIDI source window; launcher snapshots support up to 8,192 projected events including trim history.");
  const expanded: MIDIClip = { ...source, sourceStart: 0, loopOffset: 0, offset: 0, duration: end, loopLength: loop, sourceLength: loop };
  const projected: MIDIEvent[] = [...getVisibleMIDIEventsForClip(expanded), ...getVisibleMIDICCEventsForClip(expanded).map(e => ({ type: "cc" as const, timestamp: e.time, channel: e.channel, controller: e.cc, value: e.value }))]
    .sort((a, b) => a.timestamp - b.timestamp);
  const processed = applyMIDITrackEffects(projected, effects);
  const origin = clock.toBeats(source.startTime), lengthBeats = clock.toBeats(source.startTime + source.duration) - origin;
  const beatEvents = processed.map(event => ({ ...event, channel: event.channel ?? 1,
    timestamp: clock.toBeats(source.startTime + event.timestamp - offset) - origin,
    ...(event.type === "noteOff" ? { velocity: event.releaseVelocity ?? event.velocity ?? 0 } : {}),
    ...(event.type === "pitchBend" ? { value: event.value ?? event.pitchBend ?? 8192 } : {}),
  })).filter(event => event.timestamp <= lengthBeats && !(event.type === "noteOn" && event.timestamp >= lengthBeats));
  const slot = { kind: "midi", id: crypto.randomUUID(), midiSource: structuredClone(source), lengthBeats, beatEvents,
    clip: { id: crypto.randomUUID(), name: source.name, filePath: "", startTime: 0, duration: source.duration, offset: 0, color: source.color,
      volumeDB: 0, fadeIn: 0, fadeOut: 0 }, mode: "loop", follow: "none", followBeats: 4 };
  return validateLauncherMIDI(slot);
}
export function capturedLauncherMIDITracks(tracks: Track[], capture: LauncherCapture): Track[] {
  if (capture.error) throw new Error(capture.error);
  for (const row of capture.rows) if (row.kind === "midi" && !tracks.some(track => track.id === row.trackId && ["midi", "instrument"].includes(track.type) && !track.frozen))
    throw new Error("A captured MIDI destination is missing, frozen or changed type.");
  let count = 0;
  return tracks.map(track => {
    const rows = capture.rows.filter(row => row.kind === "midi" && row.trackId === track.id);
    if (!rows.length) return track;
    if (!["midi", "instrument"].includes(track.type) || track.frozen) throw new Error("Choose an unfrozen MIDI/instrument capture destination.");
    const clips = rows.filter(row => row.audible).map(row => {
      if (!finite(row.start, 0, 1e9) || !finite(row.duration, 0, 14400) || !Array.isArray(row.events) || (count += row.events.length) > 65536)
        throw new Error("The captured MIDI performance exceeds its event/timing bounds.");
      const events = structuredClone(row.events); const pairs = matchMIDINotePairs(events);
      if (events.some(event => !finite(event.timestamp, 0, row.duration) || !integer(event.channel, 1, 16))) throw new Error("Invalid captured MIDI event timing/channel.");
      for (let on = 0; on < pairs.length; ++on) if (pairs[on] >= 0) { const id = crypto.randomUUID(); events[on].notePairId = id; events[pairs[on]].notePairId = id; }
      return { id: crypto.randomUUID(), name: row.clip.name, color: row.clip.color, startTime: row.start, duration: row.duration,
        events, loopEnabled: false, preserveExactTiming: true } satisfies MIDIClip;
    });
    return { ...track, midiClips: [...track.midiClips, ...clips].sort((a, b) => a.startTime - b.startTime) };
  });
}

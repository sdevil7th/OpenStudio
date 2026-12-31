import { studioVoices } from "./studioVoices";
import type { MIDIEvent, Track } from "../store/useDAWStore";

/** Original CC0-1.0 MIDI and starting-sound descriptions. No external assets. */
export interface StockSound {
  id: string;
  name: string;
  plugin: string;
  preset: string;
  category: string;
  description: string;
  role: "bass" | "pad" | "pluck" | "lead" | "keys" | "guitar" | "drums";
}
const soundDefinitions: readonly Omit<StockSound, "preset">[] = [
  { id: "round-bass", name: "Round bass", plugin: "OpenStudio Basic Synth", category: "Bass", role: "bass", description: "Short filtered bass with a sub oscillator" },
  { id: "soft-pad", name: "Soft pad", plugin: "OpenStudio Basic Synth", category: "Pad", role: "pad", description: "Slow amplitude envelope and a dark low-pass filter" },
  { id: "glass-pluck", name: "Glass pluck", plugin: "OpenStudio Basic Synth", category: "Pluck", role: "pluck", description: "Short decay with a low sustain level" },
  { id: "clear-lead", name: "Clear lead", plugin: "OpenStudio Basic Synth", category: "Lead", role: "lead", description: "Fast attack and sustained upper register" },
  { id: "studio-keys", name: "Studio keys", plugin: "OpenStudio Piano", category: "Keys", role: "keys", description: "Studio model with expressive velocity and restrained resonance" },
  { id: "felt-sketch", name: "Felt sketch", plugin: "OpenStudio Piano", category: "Keys", role: "keys", description: "Felt model with a softer strike and longer release" },
  { id: "bright-keys", name: "Bright keys", plugin: "OpenStudio Piano", category: "Keys", role: "keys", description: "Upright model with a brighter strike" },
  { id: "clean-pick", name: "Clean pick", plugin: "OpenStudio Clean Guitar", category: "Guitar", role: "guitar", description: "Plucked strings with automatic string ownership" },
  { id: "muted-pulse", name: "Muted pulse", plugin: "OpenStudio Clean Guitar", category: "Guitar", role: "guitar", description: "Short palm-muted plucked-string pulse" },
  { id: "wide-chorus", name: "Wide chorus", plugin: "OpenStudio Clean Guitar", category: "Guitar", role: "guitar", description: "Clean plucked strings with stereo delay chorus" },
  { id: "studio-kit", name: "Studio kit", plugin: "OpenStudio Drums", category: "Drums", role: "drums", description: "GM notes, stereo Main output and a short room" },
  { id: "electronic-kit", name: "Electronic kit", plugin: "OpenStudio Drums", category: "Drums", role: "drums", description: "Electronic kit with tight hats and little ambience" },
  ...studioVoices.map(({ name, family, category, role, description }) => ({
    id: name.toLowerCase().replace(/ /g, "-"), name, plugin: "OpenStudio " + family, category, role, description,
  })),
];
export const STOCK_SOUNDS: readonly StockSound[] = soundDefinitions.map(sound => ({ ...sound, preset: `Factory - Starter ${sound.name}` }));

export interface StarterEntry {
  id: string;
  name: string;
  kind: "session" | "sound";
  description: string;
  tempo: number;
  bars: number;
  key: string;
  tags: string[];
  sounds: string[];
  lessons: string[];
}
const soundLessons = [
  "Press Play when you are ready. This sketch never starts playback or arms recording automatically.",
  "Open the track FX chain and the instrument editor. Try its Factory - Starter presets; Undo restores your previous settings.",
  "Double-click the MIDI clip to change notes or velocities in the piano roll. Save a copy to keep your version.",
];
export const STARTER_CONTENT: readonly StarterEntry[] = [
  { id: "pocket-electronics", name: "Pocket electronics", kind: "session", description: "An eight-bar drum, bass, pad and pluck arrangement for learning balance and MIDI editing.", tempo: 120, bars: 8, key: "C minor", tags: ["Electronic", "Arrangement", "Mixing"], sounds: ["electronic-kit", "round-bass", "soft-pad", "glass-pluck"], lessons: [
    "Press Play, then solo each track to learn its role. Adjust track faders and use Undo to compare your changes.",
    "Double-click the bass or pluck MIDI clip. Change note lengths or velocities, then return to the arrangement.",
    "Open the pad track FX chain. Add the stock Reverb after the instrument and try a short factory room; use bypass to compare.",
    "Try the stock Saturator after the bass instrument with a small amount of drive. Watch the output meter and compare at similar levels.",
    "Save your own project before exporting. The original MIDI and starting sounds are CC0-1.0 and can be used in your music.",
  ] },
  { id: "keys-and-strings", name: "Keys and strings", kind: "session", description: "An eight-bar piano, plucked-guitar and bass sketch with room to develop a melody.", tempo: 92, bars: 8, key: "C minor", tags: ["Keys", "Guitar", "Composition"], sounds: ["felt-sketch", "clean-pick", "round-bass"], lessons: [
    "Press Play and listen to the three parts separately with Solo. All instruments synthesize their sound; no sample library is required.",
    "Open the piano editor from its track FX chain. Compare Felt sketch and Studio keys, then Undo the recall.",
    "Open the guitar MIDI clip in the piano roll. Move one note to another octave or adjust its velocity.",
    "Duplicate a MIDI clip to extend the arrangement, then Save As to keep your own version. These original parts are CC0-1.0.",
  ] },
  { id: "rhythm-workshop", name: "Rhythm workshop", kind: "session", description: "A four-bar stock-drum and bass loop for editing hits, velocity and groove.", tempo: 100, bars: 4, key: "C minor", tags: ["Drums", "Bass", "MIDI"], sounds: ["studio-kit", "round-bass"], lessons: [
    "Press Play. The drum notes use the stock GM map: kick 36, snare 38 and closed hi-hat 42, all on stereo Main.",
    "Open the drum MIDI clip in the piano roll. Adjust alternating hi-hat velocities or remove a kick; Undo compares the change.",
    "Open the stock Drums editor to compare Studio kit and Electronic kit or adjust one piece. The step sequencer is also available for creating a new pattern.",
    "Save a new project when you want to keep your edits. The four-bar original MIDI phrase is CC0-1.0.",
  ] },
  ...STOCK_SOUNDS.map(sound => ({ id: `sound-${sound.id}`, name: sound.name, kind: "sound" as const,
    description: sound.description, tempo: 100, bars: 4, key: "C minor", tags: [sound.category, sound.plugin.replace("OpenStudio ", "")], sounds: [sound.id], lessons: soundLessons })),
];

export function findStarterContent(id: string) { return STARTER_CONTENT.find(entry => entry.id === id); }
export function starterMatches(entry: StarterEntry, query: string) {
  const text = [entry.name, entry.description, entry.key, ...entry.tags, ...entry.sounds.map(id => STOCK_SOUNDS.find(s => s.id === id)?.plugin ?? "")].join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}
export function starterNotes(entry: StarterEntry) {
  return `${entry.name}\n${entry.tempo} BPM · 4/4 · ${entry.key} · ${entry.bars} bars\n\n${entry.lessons.map((step, index) => `${index + 1}. ${step}`).join("\n\n")}\n\nContent: OpenStudio original MIDI and factory starting sounds, CC0-1.0. No external samples or plugins required. Instrument software retains its own license. https://creativecommons.org/publicdomain/zero/1.0/`;
}

// Author in beats, materialize in the project's seconds-based MIDI format.
// Every note has a paired release and a fresh identity, including repeated bars.
export function starterMIDI(role: StockSound["role"], bars: number, tempo: number): MIDIEvent[] {
  const events: MIDIEvent[] = [], beatSeconds = 60 / tempo;
  const add = (beat: number, length: number, note: number, velocity: number) => {
    const notePairId = crypto.randomUUID();
    events.push({ type: "noteOn", timestamp: beat * beatSeconds, note, velocity, channel: role === "drums" ? 10 : 1, notePairId },
      { type: "noteOff", timestamp: (beat + length) * beatSeconds, note, velocity: 0, channel: role === "drums" ? 10 : 1, notePairId });
  };
  const roots = [48, 44, 51, 46]; // Cm, Ab, Eb, Bb; original voicings/phrases.
  for (let bar = 0; bar < bars; bar++) {
    const start = bar * 4, root = roots[bar % roots.length];
    if (role === "drums") {
      for (let step = 0; step < 8; step++) add(start + step / 2, .12, 42, step % 2 ? 58 : 78);
      for (const beat of [0, 2, ...(bar % 2 ? [2.75] : [])]) add(start + beat, .18, 36, 95);
      for (const beat of [1, 3]) add(start + beat, .16, 38, beat === 1 ? 86 : 92);
    } else if (role === "bass") {
      for (const beat of [0, 1.5, 2, 3.25]) add(start + beat, beat === 0 ? 1.2 : .4, root - 12, beat === 0 ? 88 : 74);
    } else if (role === "pad" || role === "keys") {
      const third = bar % 4 === 0 ? 3 : 4;
      for (const [index, interval] of [0, third, 7].entries()) add(start + (role === "keys" ? index * .08 : 0), 3.5, root + interval + (role === "pad" ? 12 : 0), 65 + index * 5);
    } else {
      const offsets = role === "guitar" ? [0, 1, 2, 3] : [.5, 1.5, 2.5, 3.25];
      const intervals = [0, 7, 12, 7];
      offsets.forEach((offset, index) => add(start + offset, role === "lead" ? .6 : .35, root + intervals[index] + (role === "guitar" ? 0 : 12), 72 + (index % 2) * 8));
    }
  }
  return events.sort((a, b) => a.timestamp - b.timestamp || (a.type === "noteOff" ? -1 : 1));
}

export function buildStarterTracks(entry: StarterEntry, states: ReadonlyMap<string, string>, makeTrack: (id: string, name: string, color: string) => Track) {
  const colors = ["#7dd3fc", "#86efac", "#ddd6fe", "#fde68a"];
  return entry.sounds.map((id, index) => {
    const sound = STOCK_SOUNDS.find(candidate => candidate.id === id);
    const state = states.get(id);
    if (!sound || !state) throw new Error(`The complete factory sound ${id} is unavailable. The current project was kept.`);
    const track = makeTrack(crypto.randomUUID(), sound.name, colors[index % colors.length]);
    return { ...track, type: "instrument" as const, inputType: "midi" as const, inputChannelCount: 1,
      armed: false, monitorEnabled: false, volumeDB: -5, volume: Math.pow(10, -5 / 20),
      trackFXPaths: [sound.plugin], trackFXStates: [state], trackFXTypes: ["builtin"], trackFxCount: 1,
      notes: `${sound.plugin}\n${sound.preset}\nCC0-1.0 starting sound.`,
      midiClips: [{ id: crypto.randomUUID(), name: `${sound.name} · ${entry.bars} bars`, startTime: 0,
        duration: entry.bars * 4 * 60 / entry.tempo, color: track.color, events: starterMIDI(sound.role, entry.bars, entry.tempo) }],
    };
  });
}

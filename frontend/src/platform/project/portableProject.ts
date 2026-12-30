/**
 * A .osproj is metadata, never a grant to read a file path or run a plug-in.
 * Keep the original text (including unknown fields) separate from editable data.
 * Every editable route must rebuild its supported subset and compare all fields.
 */
import { checkAssistedMix, type AssistedMix } from "../../utils/assistedStrip";

type Fields = Readonly<Record<string, unknown>>;
type TimelineClip = Fields & Readonly<{
  id: string;
  startTime: number;
  duration: number;
  offset?: number;
  sampleRate?: number;
}>;
type TrackHeader = Fields & Readonly<{ id: string; clips?: readonly TimelineClip[]; midiClips?: readonly TimelineClip[] }>;

export interface PortableProject {
  readonly json: string;
  readonly data: Fields & { readonly tracks: readonly TrackHeader[] };
}

// Only for explicit desktop exports. The reduced editable ZIP descriptor
// intentionally omits this data and uses its portable settings sidecar.
export interface DesktopClipMix {
  muted: boolean;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  fadeInShape: number;
  fadeOutShape: number;
  gainEnvelope?: ReadonlyArray<{time:number; gain:number}>;
}

export interface AudioClipInput {
  desktopMix?: DesktopClipMix;
  id: string;
  name: string;
  /** Project-relative, forward-slash path, e.g. media/track-1.wav. */
  filePath: string;
  /** Timeline position, duration and offset into the source, all in seconds. */
  startTime: number;
  duration: number;
  offset: number;
  sampleRate: number;
}

export interface AudioTrackInput {
  id: string;
  name: string;
  color?: string;
  muted?: boolean;
  soloed?: boolean;
  volume?: number;
  clips: readonly AudioClipInput[];
}

export interface AudioProjectInput {
  /** A stable UUID, as required for desktop version recovery. */
  id: string;
  name: string;
  sampleRate: number;
  tempo?: number;
  tracks: readonly AudioTrackInput[];
}

interface EditableAudioProject extends AudioProjectInput {
  tempo: number;
  tracks: readonly Required<AudioTrackInput>[];
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isRecord(value: unknown): value is Fields {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function identity(id: unknown, used: Set<string>) {
  check(typeof id === "string" && id.length > 0 && id.length <= 256 &&
    !/[\u0000-\u001f]/.test(id) && !["__proto__", "constructor", "prototype"].includes(id),
    "Invalid track or clip identity.");
  check(!used.has(id), "Duplicate track or clip identity.");
  used.add(id);
}

// Limit the in-memory mobile envelope before allocating any playback resources.
function freezeJSON(value: unknown, budget: { left: number }, depth = 0) {
  check(depth <= 64 && --budget.left >= 0, "Project structure exceeds the portable limit.");
  if (typeof value === "number") check(Number.isFinite(value), "Non-finite project number.");
  if (value && typeof value === "object") {
    for (const key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      check(!["__proto__", "constructor", "prototype"].includes(key), "Unsafe project key.");
      freezeJSON((value as Fields)[key], budget, depth + 1);
    }
    Object.freeze(value);
  }
}

function validRate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 8000 && value <= 384000;
}

function time(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 1e9;
}

function records(value: unknown): Fields[] {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.every(isRecord), "Invalid clip or track list.");
  return value;
}

/** Check timeline identity and timing only. Keep unsupported desktop state opaque. */
export function readPortableProject(json: string): PortableProject {
  check(typeof json === "string" && json.length <= 16 * 1024 * 1024,
    "Project exceeds the portable reader limit.");
  const data: unknown = JSON.parse(json);
  check(isRecord(data) && data.version === "1.2.0", "Unsupported .osproj version. Expected 1.2.0.");
  freezeJSON(data, { left: 500_000 });
  check(Array.isArray(data.tracks) && data.tracks.length <= 4096, "Invalid project tracks.");
  const trackIds = new Set<string>(), clipIds = new Set<string>();
  for (const track of records(data.tracks)) {
    identity(track.id, trackIds);
    for (const list of [track.clips, track.midiClips]) {
      for (const clip of records(list)) {
        identity(clip.id, clipIds);
        check(time(clip.startTime) && time(clip.duration) && (clip.offset === undefined || time(clip.offset)),
          "Invalid clip timing.");
        check(clip.sampleRate === undefined || validRate(clip.sampleRate), "Invalid source rate.");
      }
    }
  }
  return Object.freeze({ json, data: data as PortableProject["data"] });
}

/** Return the unmodified source. Create a new document explicitly after editing. */
export function writePortableProject(project: PortableProject): string {
  return project.json;
}

// Find the insertion point in already parsed JSON. Re-serializing the desktop
// tree can round 64-bit plug-in values and change opaque state. Skip quoted
// text (including escaped quotes) and nested arrays, including other "tracks".
function trackArrayEnd(json: string) {
  let depth = 0, inTracks = false, index = -1;
  for (let i = 0; i < json.length; ++i) {
    const char = json[i];
    if (char === '"') {
      const start = i;
      while (++i < json.length && json[i] !== '"') if (json[i] === "\\") ++i;
      if (depth !== 1) continue;
      let next = i + 1;
      while (/\s/.test(json[next])) ++next;
      if (json[next] === ":" && JSON.parse(json.slice(start, i + 1)) === "tracks") {
        check(index < 0 && !inTracks, "Duplicate top-level tracks.");
        inTracks = true;
      }
    } else if (char === "{" || char === "[") ++depth;
    else if (char === "}" || char === "]") {
      if (--depth === 1 && inTracks) {
        check(char === "]", "Invalid desktop track list.");
        index = i;
        inTracks = false;
      }
    }
  }
  check(index >= 0, "Missing desktop track list.");
  return index;
}

/** Append only new audio to a collected copy. Never deserialize desktop effects into the editor. */
export function readCollectedProject(json: string) {
  const { data } = readPortableProject(json);
  check(data.mediaPathMode === "project-relative-v1" && data.tracks.length > 0,
    "Use Collect audio copy in desktop Project Manager and select its .osproj file.");
  const index = trackArrayEnd(json);
  let endTime = 0;
  for (const track of data.tracks) {
    for (const clips of [track.clips, track.midiClips]) {
      for (const clip of clips ?? []) endTime = Math.max(endTime, clip.startTime + clip.duration);
    }
  }
  return {
    endTime,
    data,
    append(tracks: readonly (AudioTrackInput & {
      pan?: number; phase?: boolean; recordSafe?: boolean; soloSafe?: true; assistedMix?: AssistedMix;
    })[]): PortableProject {
      check(tracks.length > 0 && tracks.every(track => track.clips.length), "Add an audio take first.");
      const additions = tracks.map(track => {
        const pan = track.pan ?? 0;
        check(Number.isFinite(pan) && Math.abs(pan) <= 1, "Invalid overdub pan.");
        check(track.soloSafe === undefined || track.soloSafe === true, "Invalid overdub Solo Safe setting.");
        if (track.assistedMix !== undefined) checkAssistedMix(track.assistedMix);
        return JSON.stringify({
          ...serializeTrack(track), pan,
          ...(track.phase === true && {phaseInverted:true}),
          ...(track.recordSafe === true && {recordSafe:true}),
          ...(track.soloSafe === true && {soloSafe:true}),
          ...(track.assistedMix && {assistedMix:track.assistedMix}),
        });
      }).join(",");
      // Re-check the combined document, including collisions with MIDI clip IDs.
      return readPortableProject(json.slice(0, index) + "," + additions + json.slice(index));
    },
  };
}

// Match ProjectMedia.cpp safeRelative on all hosts. Never accept a host path or URL.
function safeMediaPath(path: string) {
  return typeof path === "string" && !path.startsWith("~") && path.length <= 32768 && !/[\\:<>"|?*\u0000-\u001f]/.test(path)
    && path.split("/").every(part => part.length > 0 && !/[. ]$/.test(part)
      && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

function label(value: string) {
  check(typeof value === "string" && value.length <= 32768, "Invalid project, track or clip name.");
  return value;
}

function serializeMix(clip: AudioClipInput) {
  const mix = clip.desktopMix;
  if (mix === undefined) return { volumeDB: 0, fadeIn: 0, fadeOut: 0 };
  const { muted, gain, fadeIn, fadeOut, fadeInShape, fadeOutShape, gainEnvelope } = mix;
  check(typeof muted === "boolean" && Number.isFinite(gain) && gain >= 0 && gain <= 2
    && [fadeIn, fadeOut].every(x => Number.isFinite(x) && x >= 0) && fadeIn + fadeOut <= clip.duration + 1e-9
    && [fadeInShape, fadeOutShape].every(n => Number.isInteger(n) && n >= 0 && n <= 4), "Invalid desktop clip mix.");
  let last = -1;
  check(gainEnvelope === undefined || (Array.isArray(gainEnvelope) && gainEnvelope.length <= 70
    && !fadeIn && !fadeOut), "Invalid desktop fade points.");
  const points = gainEnvelope?.map(point => {
    check(point && Number.isFinite(point.time) && point.time >= 0 && point.time > last && point.time <= clip.duration
      && Number.isFinite(point.gain) && point.gain >= 0 && point.gain <= 1, "Invalid desktop fade point.");
    last = point.time;
    return { time: point.time, gain: point.gain };
  });
  return {
    muted: muted || gain === 0, volumeDB: gain === 0 ? -60 : Math.max(-60, 20 * Math.log10(gain)),
    fadeIn, fadeOut, fadeInShape, fadeOutShape, ...(points?.length && { gainEnvelope: points }),
  };
}

function serializeTrack(track: AudioTrackInput) {
  const { color = "#60a5fa", muted = false, soloed = false, volume = 1 } = track;
  check(typeof volume === "number" && volume >= 0 && volume <= 1, "Invalid track volume.");
  check(typeof muted === "boolean" && typeof soloed === "boolean", "Invalid mute or solo state.");
  check(typeof color === "string" && /^#[\da-f]{6}$/i.test(color), "Invalid track color.");
  // Native MixerGain treats its finite -60 dB floor as silence.
  // Avoid sub-ULP differences in log10 between browser engines on recall.
  const volumeDB = volume === 0 ? -60 : Number(Math.max(-60, 20 * Math.log10(volume)).toFixed(8));
  return {
    id: track.id, name: label(track.name), color, type: "audio", inputType: "stereo",
    volume, volumeDB, muted, soloed, pan: 0, armed: false, monitorEnabled: false,
    midiClips: [], automationLanes: [], sends: [],
    clips: track.clips.map(clip => {
      check(safeMediaPath(clip.filePath), "Audio files require a safe project-relative path.");
      check(time(clip.startTime) && time(clip.duration) && clip.duration > 0 && time(clip.offset)
        && validRate(clip.sampleRate), "Invalid clip timing or source rate.");
      return {
        id: clip.id, name: label(clip.name), filePath: clip.filePath, color,
        startTime: clip.startTime, duration: clip.duration, offset: clip.offset,
        sampleRate: clip.sampleRate, ...serializeMix(clip),
      };
    }),
  };
}

/** Write a new plain-audio session with adjacent media, using desktop schema 1.2.0. */
export function createAudioProject(input: AudioProjectInput): PortableProject {
  check(typeof input.id === "string" &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.id), "Provide a persistent project UUID.");
  check([44100, 48000, 88200, 96000, 192000].includes(input.sampleRate), "Unsupported project sample rate.");
  const { tempo = 120 } = input;
  check(typeof tempo === "number" && tempo >= 20 && tempo <= 999, "Invalid project tempo.");
  return readPortableProject(JSON.stringify({
    version: "1.2.0", automationCurveVersion: 2, mediaPathMode: "project-relative-v1",
    projectPersistentId: input.id, projectName: label(input.name), projectSampleRate: input.sampleRate,
    projectAudioImportPolicy: "preserve", tempo, timeSignature: { numerator: 4, denominator: 4 },
    masterVolume: 1, masterPan: 0, tracks: input.tracks.map(serializeTrack),
  }));
}

export function sameFields(a: unknown, b: unknown, derivedClipGains = false): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length &&
    a.every((child, i) => sameFields(child, b[i], derivedClipGains));
  return isRecord(a) && isRecord(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      // log10 and curved fades can differ by a few ULPs between engines.
      // Keep the plain editable descriptor, paths and timing strictly exact.
      if (derivedClipGains && (key === "volumeDB" || key === "gain")
        && typeof a[key] === "number" && typeof b[key] === "number")
        return Math.abs(a[key] - b[key]) < 1e-12;
      return sameFields(a[key], b[key], derivedClipGains &&
        (key === "tracks" || key === "clips" || key === "gainEnvelope"));
    });
}

/**
 * Admit only documents whose entire saved state is representable by this editor.
 * A desktop project with FX, MIDI or unknown fields must stay intact for desktop.
 */
export function toAudioProject(project: PortableProject): EditableAudioProject {
  const { data } = project;
  const tracks = data.tracks.map(track => ({
    id: track.id, name: track.name, color: track.color,
    muted: track.muted, soloed: track.soloed, volume: track.volume,
    clips: records(track.clips).map(clip => ({
      id: clip.id, name: clip.name, filePath: clip.filePath, startTime: clip.startTime,
      duration: clip.duration, offset: clip.offset, sampleRate: clip.sampleRate,
    })),
  }));
  // createAudioProject revalidates the subset before any untrusted fields escape.
  const candidate = {
    id: data.projectPersistentId, name: data.projectName, sampleRate: data.projectSampleRate,
    tempo: data.tempo, tracks,
  } as EditableAudioProject;
  check(sameFields(data, createAudioProject(candidate).data),
    "This project contains unsupported desktop settings. Open the original in OpenStudio desktop.");
  return candidate;
}

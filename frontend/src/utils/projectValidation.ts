import { parseLinkedVideo } from "./linkedVideo";
import { parseProductionDocument } from "./productionDocument";
import { parsePlacement } from "./dialoguePlacement";
import {parseSpeechProvenance} from "./speechSynthesis";
import { parseStemHistory } from "./stemWorkflow";
import { parseAIHistory } from "./aiHistory";
import { parsePitchEditSession } from "./pitchEditSession";
import { createLauncherDocument, parseLauncherDocument } from "./clipLauncher";
import { parseChordTrack } from "./compositionHarmony";
import { parseArticulationMap } from "./midiArticulations";
import { parseDrumPattern } from "./drumPatterns";
// Validate before newProject() retires the current document. Deliberately reject
// broken identities/graphs instead of silently dropping a user's tracks/clips.
import { validateWarpMap, validTimingGroove, type WarpMarker } from "./audioWarp";
type RecordValue = Record<string, unknown>;
export interface GraphTrack {
  id: string;
  isFolder?: boolean;
  parentFolderId?: string;
  sends?: Array<{ destTrackId: string }>;
}

export function graphProblem(tracks: readonly GraphTrack[]): string | null {
  const index = new Map(tracks.map(track => [track.id, track]));
  if (index.size !== tracks.length) return "Duplicate track IDs";
  const cyclic = (edges: Map<string, string[]>) => {
    const incoming = new Map(tracks.map(track => [track.id, 0]));
    for (const destinations of edges.values()) for (const destination of destinations)
      incoming.set(destination, (incoming.get(destination) ?? 0) + 1);
    const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
    for (let cursor = 0; cursor < queue.length; ++cursor) for (const target of edges.get(queue[cursor]) ?? []) {
      const count = incoming.get(target)! - 1;
      incoming.set(target, count);
      if (count === 0) queue.push(target);
    }
    return queue.length !== tracks.length;
  };
  const folders = new Map<string, string[]>(), sends = new Map<string, string[]>();
  for (const track of tracks) {
    if (track.parentFolderId) {
      if (!index.get(track.parentFolderId)?.isFolder) return "A folder parent is missing or is not a folder";
      folders.set(track.id, [track.parentFolderId]);
    }
    const targets = (track.sends ?? []).map(send => send.destTrackId);
    if (targets.some(target => !index.has(target))) return "A send destination is missing";
    if (new Set(targets).size !== targets.length) return "Duplicate sends to the same destination";
    sends.set(track.id, targets);
  }
  if (cyclic(folders)) return "Folder relationships contain a cycle";
  if (cyclic(sends)) return "Track sends contain a feedback cycle";
  return null;
}

function object(value: unknown, location: string): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${location} must be an object`);
  return value as RecordValue;
}
function list(owner: RecordValue, key: string, maximum: number): unknown[] {
  if (owner[key] == null) return [];
  if (!Array.isArray(owner[key]) || owner[key].length > maximum) throw new Error(`Invalid or oversized ${key}`);
  return owner[key];
}
function id(value: unknown, location: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256 || /[\u0000-\u001f]/.test(value)
    || ["__proto__", "prototype", "constructor"].includes(value)) throw new Error(`Invalid ${location} ID`);
  return value;
}
function optionalText(owner: RecordValue, key: string, maximum = 32768) {
  if (owner[key] != null && (typeof owner[key] !== "string" || owner[key].length > maximum))
    throw new Error(`Invalid ${key}`);
}
export function validateUnavailableFXSlots(track: RecordValue) {
  const pendingKeys = new Set<string>();
  for (const value of list(track, "unavailableFX", 512)) {
    const slot = object(value, "Unavailable FX slot");
    if ((slot.chain !== "input" && slot.chain !== "track") || typeof slot.key !== "string" || !slot.key
      || pendingKeys.has(slot.key) || !Number.isInteger(slot.originalIndex) || (slot.originalIndex as number) < 0
      || (slot.originalIndex as number) >= 512 || typeof slot.pluginPath !== "string" || !slot.pluginPath)
      throw new Error("Invalid unavailable FX slot");
    pendingKeys.add(slot.key);
    optionalText(slot, "pluginPath");
    optionalText(slot, "state", 89_478_496);
  }
}

function bounded(owner: RecordValue, key: string, fallback: number, minimum: number, maximum: number) {
  const value = owner[key];
  owner[key] = typeof value === "number" && Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, value)) : fallback;
}
function timing(owner: RecordValue, key: string, fallback = 0) {
  if (owner[key] == null) owner[key] = fallback;
  if (typeof owner[key] !== "number" || !Number.isFinite(owner[key]) || owner[key] < 0 || owner[key] > 1e9)
    throw new Error(`Invalid clip ${key}`);
}
function midiNumber(event: RecordValue, key: string, min: number, max: number, required = false) {
  if (!required && event[key] === undefined) return;
  const value = event[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw new Error(`Invalid MIDI ${key}`);
}
function validateMIDI(owner: RecordValue) {
  for (const value of list(owner, "events", 1_000_000)) {
    const event = object(value, "MIDI event");
    if (event.notePairId !== undefined && (typeof event.notePairId !== "string"
      || event.notePairId.length === 0 || event.notePairId.length > 1024))
      throw new Error("Invalid MIDI note pair identity");
    midiNumber(event, "timestamp", 0, 1e9, true);
    if (!["noteOn", "noteOff", "cc", "pitchBend", "programChange", "channelPressure", "polyPressure"].includes(String(event.type)))
      throw new Error("Invalid MIDI event type");
    midiNumber(event, "channel", 1, 16);
    midiNumber(event, "note", 0, 127, ["noteOn", "noteOff", "polyPressure"].includes(String(event.type)));
    midiNumber(event, "controller", 0, 127, event.type === "cc");
    midiNumber(event, "value", 0, event.type === "pitchBend" ? 16383 : 127, event.type === "cc");
    for (const key of ["velocity", "releaseVelocity"]) midiNumber(event, key, 0, 127);
    midiNumber(event, "pitchBend", -1, 1);
    for (const key of ["pressure", "slide", "probability"]) midiNumber(event, key, 0, 1);
    midiNumber(event, "chance", 0, 100);
    for (const key of ["playCount", "velocityVariance", "centOffset"])
      midiNumber(event, key, key === "centOffset" ? -1e9 : 0, 1e9);
  }
  for (const value of list(owner, "ccEvents", 1_000_000)) {
    const event = object(value, "MIDI CC event");
    midiNumber(event, "time", 0, 1e9, true);
    midiNumber(event, "cc", 0, 127, true);
    midiNumber(event, "value", 0, 127, true);
    midiNumber(event, "channel", 1, 16);
  }
}
function inspectEnvelope(root: unknown) {
  const stack = [{ value: root, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (depth > 64) throw new Error("Project structure exceeds the safety limit");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Project contains a non-finite number");
    if (value && typeof value === "object") {
      for (const key in value) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        if (++nodes > 2_000_000) throw new Error("Project structure exceeds the safety limit");
        const child = (value as RecordValue)[key];
        if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Project contains an unsafe property name");
        if (typeof child === "number" && !Number.isFinite(child)) throw new Error("Project contains a non-finite number");
        if (child && typeof child === "object") stack.push({ value: child, depth: depth + 1 });
      }
    }
  }
}

export function parseValidatedProject(json: string): RecordValue & { tracks: RecordValue[] } {
  if (json.length > 256 * 1024 * 1024) throw new Error("Project exceeds the 256 MiB limit");
  const data = object(JSON.parse(json), "Project");
  inspectEnvelope(data);
  data.productionDocument = parseProductionDocument(data.productionDocument);
  if (data.stemSeparations !== undefined) data.stemSeparations = parseStemHistory(data.stemSeparations);
  if (data.aiGenerationHistory !== undefined) data.aiGenerationHistory = parseAIHistory(data.aiGenerationHistory);
  if (data.chordTrack !== undefined) data.chordTrack = parseChordTrack(data.chordTrack);
  const articulationMaps = list(data, "articulationMaps", 64).map(parseArticulationMap);
  if (new Set(articulationMaps.map(map => map.id)).size !== articulationMaps.length) throw new Error("Duplicate articulation map IDs");
  if (data.articulationMaps !== undefined) data.articulationMaps = articulationMaps;
  if (data.stepSequencer !== undefined) data.stepSequencer = parseDrumPattern(data.stepSequencer);
  if (data.drumPatterns !== undefined) {
    const patterns = list(data, "drumPatterns", 128).map(parseDrumPattern);
    if (new Set(patterns.map(pattern => pattern.id)).size !== patterns.length) throw new Error("Duplicate drum pattern IDs");
    data.drumPatterns = patterns;
  }
  if (data.timingGrooves !== undefined) {
    const grooves = list(data, "timingGrooves", 64);
    if (grooves.some(groove => !validTimingGroove(groove)) || new Set(grooves.map(groove => (groove as { id: string }).id)).size !== grooves.length)
      throw new Error("Invalid or duplicate timing groove");
  }
  optionalText(data, "metronomeClickPath");
  optionalText(data, "metronomeAccentPath");
  if (!Array.isArray(data.tracks)) throw new Error("Project tracks must be an array");
  const tracks = list(data, "tracks", 4096).map(track => object(track, "Track"));
  const clipIds = new Set<string>();
  let totalClips = 0;
  const validateClips = (items: unknown[], unique: boolean) => items.map(value => {
    const clip = object(value, "Clip");
    const clipId = id(clip.id, "clip");
    if (++totalClips > 100_000 || (unique && clipIds.has(clipId))) throw new Error("Too many clips or duplicate clip IDs");
    if (unique) clipIds.add(clipId);
    timing(clip, "startTime"); timing(clip, "duration"); timing(clip, "offset");
    if (clip.takeStartOffset !== undefined && (typeof clip.takeStartOffset !== "number"
      || !Number.isFinite(clip.takeStartOffset) || Math.abs(clip.takeStartOffset) > 1e9))
      throw new Error("Invalid take start offset");
    optionalText(clip, "filePath"); optionalText(clip, "name");
    if (clip.linkedVideo !== undefined) {
      clip.linkedVideo = parseLinkedVideo(clip.linkedVideo);
      const video = clip.linkedVideo as ReturnType<typeof parseLinkedVideo>;
      if (clip.locked !== true || !!clip.muted !== video.audioRemoved || Number(clip.offset) + Number(clip.duration) > video.duration + 1e-8
          || clip.reversed || clip.warp || clip.pitchSession || clip.launcherStretch || clip.playbackRate && clip.playbackRate !== 1) throw new Error("Invalid linked video clip state.");
    }
    if (clip.pitchSession !== undefined) clip.pitchSession = parsePitchEditSession(clip.pitchSession, clip.duration as number);
    if(clip.dialoguePlacement!==undefined)clip.dialoguePlacement=parsePlacement(clip.dialoguePlacement,String(clip.id));
    if(clip.speechSynthesis!==undefined)clip.speechSynthesis=parseSpeechProvenance(clip.speechSynthesis);
    if(clip.launcherStretch!==undefined){
      const provenance=object(clip.launcherStretch,"Launcher stretch provenance"),source=object(provenance.source,"Launcher stretch source");
      if(source.launcherStretch!==undefined||source.warp!==undefined||source.takes!==undefined||provenance.version!==1||provenance.latencyCompensated!==true
        ||typeof provenance.beats!=="number"||!Number.isFinite(provenance.beats)||provenance.beats<1||provenance.beats>64
        ||typeof provenance.downbeatSeconds!=="number"||!Number.isFinite(provenance.downbeatSeconds)||provenance.downbeatSeconds<0
        ||provenance.loopCrossfadeSamples!==240)throw new Error("Invalid launcher stretch provenance");
      provenance.source=validateClips([source],false)[0];
      if(provenance.downbeatSeconds>=(source.duration as number))throw new Error("Invalid launcher downbeat");
    }
    if (clip.warp !== undefined) {
      const warp = object(clip.warp, "Audio warp");
      const original = object(warp.original, "Audio warp source");
      if (original.warp !== undefined) throw new Error("Nested audio warp sources are unsupported");
      warp.original = validateClips([original], false)[0];
      optionalText(warp, "renderedFile"); optionalText(warp, "fingerprint", 16 * 1024 * 1024);
      if (typeof warp.renderedFile !== "string" || !warp.renderedFile || typeof warp.fingerprint !== "string") throw new Error("Invalid audio warp output identity");
      const markers = list(warp, "markers", 1024).map(value => object(value, "Warp marker"));
      if (validateWarpMap(markers as unknown as WarpMarker[], original.duration as number, original.sampleRate as number || 48000)) throw new Error("Invalid audio warp map");
    }
    if (clip.takes !== undefined) clip.takes = validateClips(list(clip, "takes", 1024), false);
    for (const value of list(clip, "crossfadeLayers", 256)) {
      const layer = object(value, "Clip crossfade layer");
      optionalText(layer, "id", 1_000_000);
      if (typeof layer.id !== "string" || !layer.id) throw new Error("Invalid crossfade layer ID");
      for (const member of list(layer, "memberClipIds", 4096)) id(member, "crossfade member");
      if (layer.offset !== undefined && (typeof layer.offset !== "number" || !Number.isFinite(layer.offset) || Math.abs(layer.offset) > 1e9))
        throw new Error("Invalid crossfade layer offset");
      let previousTime = -1;
      for (const value of list(layer, "points", 16384)) {
        const point = object(value, "Crossfade gain point");
        timing(point, "time"); midiNumber(point, "gain", 0, 1, true);
        if ((point.time as number) <= previousTime) throw new Error("Crossfade points must increase in time");
        previousTime = point.time as number;
      }
      if (!(layer.points as unknown[])?.length) throw new Error("Crossfade gain points are missing");
      const settings = object(layer.settings, "Crossfade settings");
      midiNumber(settings, "fadeInShape", 0, 4); midiNumber(settings, "fadeOutShape", 0, 4);
      if (settings.transitionLength !== undefined) {
        midiNumber(settings, "transitionLength", Number.MIN_VALUE, 1e9, true);
      }
    }
    if (clip.sampleRate != null) bounded(clip, "sampleRate", 44100, 8000, 384000);
    if (clip.playbackRate != null) bounded(clip, "playbackRate", 1, 0.01, 100);
    validateMIDI(clip);
    if (clip.harmonySource !== undefined) {
      const source = object(clip.harmonySource, "Harmony source"); source.chordTrack = parseChordTrack(source.chordTrack);
      if (!Number.isInteger(source.channel) || (source.channel as number) < 1 || (source.channel as number) > 16
        || typeof source.fingerprint !== "string" || source.fingerprint.length > 8_000_000) throw new Error("Invalid harmony clip snapshot");
    }
    if (clip.drumPattern !== undefined) {
      const source = object(clip.drumPattern, "Drum pattern source");
      source.pattern = parseDrumPattern(source.pattern);
      if (!Number.isInteger(source.repeats) || (source.repeats as number) < 1 || (source.repeats as number) > 16
        || typeof source.fingerprint !== "string" || source.fingerprint.length > 8_000_000) throw new Error("Invalid drum pattern clip source");
    }
    if (clip.quantizeBackup != null) validateMIDI(object(clip.quantizeBackup, "MIDI quantize backup"));
    for (const key of ["notes", "pitchBendEvents"]) {
      for (const event of list(clip, key, 1_000_000)) object(event, `MIDI ${key}`);
    }
    return clip;
  });
  const pluginFields = (owner: RecordValue) => {
    for (const key of ["inputFXPaths", "trackFXPaths", "masterFXPaths"])
      for (const path of list(owner, key, 256)) if (typeof path !== "string" || path.length > 32768)
        throw new Error(`Invalid ${key}`);
    for (const key of ["inputFXStates", "trackFXStates", "masterFXStates"])
      for (const state of list(owner, key, 256)) if (state != null && (typeof state !== "string" || state.length > 89_478_496))
        throw new Error(`Invalid or oversized ${key}`);
    optionalText(owner, "instrumentState", 89_478_496);
    optionalText(owner, "instrumentPlugin");
  };
  for (const track of tracks) {
    id(track.id, "track");
    if (track.articulationMapId !== undefined && (typeof track.articulationMapId !== "string" || !articulationMaps.some(map => map.id === track.articulationMapId))) throw new Error("A track refers to a missing articulation map");
    optionalText(track, "name"); optionalText(track, "color", 256);
    if (track.type == null) track.type = "audio";
    if (!["audio", "midi", "instrument", "bus", "ai"].includes(String(track.type))) throw new Error("Unknown track type");
    if (track.parentFolderId != null && track.parentFolderId !== "") id(track.parentFolderId, "folder");
    track.clips = validateClips(list(track, "clips", 100_000), true);
    if (track.frozen !== true || track.freezeCaptureStage !== "postInsert") delete track.freezeCaptureStage;
    if (track.linkedVideoOwner !== undefined && typeof track.linkedVideoOwner !== "boolean") throw new Error("Invalid linked video track.");
    if (track.linkedVideoOwner) {
      if (track.type !== "audio" || (track.clips as RecordValue[]).some(c => !c.linkedVideo) || track.armed || track.frozen || track.instrumentPlugin || track.builtInInstrument || track.recordSafe !== true || Array.isArray(track.midiClips) && track.midiClips.length > 0) throw new Error("Invalid linked video owner.");
    } else if ((track.clips as RecordValue[]).some(c => c.linkedVideo)) throw new Error("Linked video clips need their own video header.");
    track.midiClips = validateClips(list(track, "midiClips", 100_000), true);
    track.takes = list(track, "takes", 1024).map(lane => {
      if (!Array.isArray(lane)) throw new Error("Invalid take lane");
      return validateClips(lane, false);
    });
    optionalText(track, "takeLaneClipId", 256);
    const compIds = new Set<string>();
    if (track.takeComps !== undefined) track.takeComps = list(track, "takeComps", 1024).map(value => {
      const comp = object(value, "Take comp");
      const compId = id(comp.id, "take comp");
      if (compIds.has(compId)) throw new Error("Duplicate take comp IDs");
      compIds.add(compId);
      optionalText(comp, "name"); timing(comp, "startTime"); timing(comp, "duration");
      if ((comp.duration as number) <= 0) throw new Error("Invalid comp duration");
      if (typeof comp.crossfadeMs !== "number" || comp.crossfadeMs < 0 || comp.crossfadeMs > 50) throw new Error("Invalid comp crossfade");
      comp.original = validateClips([comp.original], false)[0];
      comp.sources = validateClips(list(comp, "sources", 128), false);
      if (!(comp.sources as unknown[]).length) throw new Error("Comp sources are missing");
      const sourceRanges = (comp.sources as RecordValue[]).map(source => {
        const start = (source.startTime as number) - (comp.startTime as number);
        const end = start + (source.duration as number);
        if (start < 0 || end <= start || end > (comp.duration as number) + 1e-8) throw new Error("Invalid comp source duration");
        return { start, end };
      });
      const validateRegions = (regions: unknown[]) => {
        let previousEnd = 0;
        const regionIds = new Set<string>();
        for (const value of regions) {
          const region = object(value, "Comp region"), regionId = id(region.id, "comp region");
          if (regionIds.has(regionId)) throw new Error("Duplicate comp region IDs");
          regionIds.add(regionId);
          timing(region, "start"); timing(region, "end");
          if (!Number.isInteger(region.source) || (region.source as number) < 0 || (region.source as number) >= (comp.sources as unknown[]).length)
            throw new Error("Invalid comp source");
          const source = sourceRanges[region.source as number];
          if ((region.start as number) < Math.max(previousEnd, source.start) || (region.end as number) <= (region.start as number)
            || (region.end as number) > Math.min(comp.duration as number, source.end)) throw new Error("Invalid comp region range");
          previousEnd = region.end as number;
        }
        if (!regions.length) throw new Error("Comp regions are missing");
      };
      validateRegions(list(comp, "regions", 2048));
      const ids = list(comp, "clipIds", 2048).map(value => id(value, "comp output"));
      if (new Set(ids).size !== ids.length || !ids.length) throw new Error("Invalid comp output IDs");
      optionalText(comp, "fingerprint", 16 * 1024 * 1024);
      if (typeof comp.fingerprint !== "string") throw new Error("Missing comp fingerprint");
      if (comp.flattened !== undefined && typeof comp.flattened !== "boolean") throw new Error("Invalid flattened comp state");
      if (comp.detached !== undefined && typeof comp.detached !== "boolean") throw new Error("Invalid detached comp state");
      const playlistIds = new Set<string>(), playlistNames = new Set<string>();
      if (comp.playlists !== undefined) for (const entry of list(comp, "playlists", 16)) {
        const playlist = object(entry, "Comp playlist"), key = id(playlist.id, "comp playlist");
        if (playlistIds.has(key) || typeof playlist.name !== "string" || !playlist.name.trim() || playlist.name.length > 80
          || /[\u0000-\u001f\u007f]/.test(playlist.name) || playlistNames.has(playlist.name.toLowerCase())) throw new Error("Invalid comp playlist name/identity");
        playlistIds.add(key); playlistNames.add(playlist.name.toLowerCase());
        if (typeof playlist.crossfadeMs !== "number" || !Number.isFinite(playlist.crossfadeMs) || playlist.crossfadeMs < 0 || playlist.crossfadeMs > 50) throw new Error("Invalid playlist crossfade");
        validateRegions(list(playlist, "regions", 2048));
      }
      if (comp.activePlaylistId !== undefined && !playlistIds.has(String(comp.activePlaylistId))) throw new Error("Missing active comp playlist");
      if (comp.bounced !== undefined && typeof comp.bounced !== "boolean") throw new Error("Invalid comp bounce state");
      return comp;
    });
    for (const key of ["automationLanes", "midiEffects"]) for (const item of list(track, key, 4096)) object(item, key);
    const sends = list(track, "sends", 4096).map(send => object(send, "Send"));
    for (const send of sends) {
      id(send.destTrackId, "send destination");
      if (send.sourceChannel == null) send.sourceChannel = 0;
      if (typeof send.sourceChannel !== "number" || !Number.isInteger(send.sourceChannel)
        || send.sourceChannel < 0 || send.sourceChannel > 62 || send.sourceChannel % 2 !== 0)
        throw new Error("Invalid send output pair");
      bounded(send, "level", 0.5, 0, 4); bounded(send, "pan", 0, -1, 1);
      bounded(send, "trimDB", 0, -60, 12);
      for (const [key, fallback] of [["enabled", true], ["preFader", false], ["phaseInvert", false]] as const) {
        if (send[key] == null) send[key] = fallback;
        if (typeof send[key] !== "boolean") throw new Error(`Invalid send ${key}`);
      }
    }
    track.sends = sends;
    bounded(track, "volume", 1, 0, 16); bounded(track, "volumeDB", 0, -150, 24);
    bounded(track, "pan", 0, -1, 1);
    bounded(track, "inputChannelCount", 2, 1, 64); bounded(track, "inputStartChannel", 0, 0, 1023);
    bounded(track, "trackChannelCount", 2, 1, 64);
    bounded(track, "stereoWidth", 100, 0, 200);
    bounded(track, "outputStartChannel", 0, 0, 1023);
    bounded(track, "outputChannelCount", 2, 1, 64);
    bounded(track, "playbackOffsetMs", 0, -1e9, 1e9);
    bounded(track, "activeTakeIndex", 0, 0, (track.takes as unknown[]).length);
    for (const [key, fallback] of [["masterSendEnabled", true], ["phaseInverted", false], ["recordSafe", false]] as const) {
      if (track[key] == null) track[key] = fallback;
      if (typeof track[key] !== "boolean") throw new Error(`Invalid track ${key}`);
    }
    optionalText(track, "notes");
    validateUnavailableFXSlots(track);
    pluginFields(track);
  }
  const problem = graphProblem(tracks as unknown as GraphTrack[]);
  if (problem) throw new Error(problem);
  bounded(data, "tempo", 120, 20, 999); bounded(data, "masterVolume", 1, 0, 16); bounded(data, "masterPan", 0, -1, 1);
  if (data.timeSignature != null) {
    const signature = object(data.timeSignature, "Time signature");
    bounded(signature, "numerator", 4, 1, 32);
    if (![1, 2, 4, 8, 16, 32, 64].includes(Number(signature.denominator))) signature.denominator = 4;
  }
  for (const key of ["markers", "regions", "tempoMarkers", "masterAutomationLanes", "mixerSnapshots", "trackGroups", "quantizePresets", "midiLearnMappings"])
    for (const item of list(data, key, 100_000)) object(item, key);
  if (data.undoHistory != null) {
    const history = object(data.undoHistory, "Undo history");
    for (const key of ["undoStack", "redoStack"]) for (const entry of list(history, key, 10000)) {
      const command = object(entry, "Undo entry"); optionalText(command, "type"); optionalText(command, "description");
    }
  }
  pluginFields(data);
  data.clipLauncher = data.clipLauncher === undefined ? createLauncherDocument() : parseLauncherDocument(data.clipLauncher, tracks as unknown as Array<{ id: string }>);
  return { ...data, tracks };
}

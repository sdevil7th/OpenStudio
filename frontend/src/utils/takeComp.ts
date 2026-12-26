import type { AudioClip, Track } from "../store/useDAWStore";
import { interpolateClipGain, planClipCrossfades, sampleGain, windowCrossfadeLayers } from "./clipCrossfades";
import { fadeCurve } from "./fadeUtils";
import { warpFingerprint, warpIsCurrent } from "./audioWarp";
import { pitchSessionSourceRevision } from "./pitchEditSession";

export interface TakeCompRegion { id: string; source: number; start: number; end: number }
export interface TakeCompPlaylist { id: string; name: string; regions: TakeCompRegion[]; crossfadeMs: number }
export interface TakeComp {
  id: string;
  name: string;
  startTime: number;
  duration: number;
  original: AudioClip;
  sources: AudioClip[];
  regions: TakeCompRegion[];
  crossfadeMs: number;
  clipIds: string[];
  fingerprint: string;
  flattened?: boolean;
  detached?: boolean;
  playlists?: TakeCompPlaylist[];
  activePlaylistId?: string;
  bounced?: boolean;
}
export const TAKE_LANE_HEIGHT = 56;
export const TAKE_LANE_TOOLBAR_HEIGHT = 32;
/** A stable original ID also resolves after materialisation changes output IDs. */
export function expandedTakeComp(track: Pick<Track, "takeLaneClipId" | "takeComps" | "clips">): TakeComp | undefined {
  if (!track.takeLaneClipId) return;
  const saved = track.takeComps?.find(comp => comp.original.id === track.takeLaneClipId || comp.clipIds.includes(track.takeLaneClipId!));
  if (saved) return saved;
  const clip = track.clips.find(clip => clip.id === track.takeLaneClipId);
  try { return clip ? createTakeComp(clip) : undefined; } catch { return; }
}
export function takeLaneHeight(track: Pick<Track, "takeLaneClipId" | "takeComps" | "clips">): number {
  if (!track.takeLaneClipId) return 0;
  // Do not clone source banks or create IDs while computing row geometry.
  const saved = track.takeComps?.find(comp => comp.original.id === track.takeLaneClipId || comp.clipIds.includes(track.takeLaneClipId!));
  let count = saved?.sources.length ?? 0;
  if (!saved) {
    const visit = (clip: AudioClip, depth: number) => {
      if (depth > 16 || count >= 128 || clip.duration <= 0) return;
      ++count; clip.takes?.forEach(take => visit(take, depth + 1));
    };
    const clip = track.clips.find(clip => clip.id === track.takeLaneClipId); if (clip) visit(clip, 0);
  }
  return count ? TAKE_LANE_TOOLBAR_HEIGHT + count * TAKE_LANE_HEIGHT : 0;
}

export function takeCompBounceProblem(comp: TakeComp): string | null {
  if (comp.duration > 1800) return "A comp bounce is limited to 30 minutes.";
  if (comp.sources.some(source => (source.playbackRate ?? 1) !== 1 || (source.pitchSemitones ?? 0) !== 0 || source.reversed))
    return "Render speed, pitch or reversed takes to audio before comping/bouncing.";
  return null;
}
export const copyCompData = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const EPS = 1e-8;

export function createTakeComp(clip: AudioClip): TakeComp {
  const sources: AudioClip[] = [];
  const collect = (item: AudioClip, depth = 0) => {
    // Timeline splits retain empty alternate slots on the side where that
    // take has no content. They are not auditionable lanes.
    if (depth > 0 && item.duration === 0) return;
    if (depth > 16 || sources.length >= 128) throw new Error("This take stack exceeds the editor's 128-source limit.");
    if (!item.filePath || !Number.isFinite(item.duration) || item.duration <= 0 || !Number.isFinite(item.offset) || item.offset < 0)
      throw new Error("This take has invalid audio timing.");
    if ((item.playbackRate ?? 1) !== 1 || (item.pitchSemitones ?? 0) !== 0 || item.reversed)
      throw new Error("Render speed, pitch or reversed takes to audio before comping.");
    const { takes, activeTakeIndex: _active, compSessionId: _comp, ...source } = copyCompData(item);
    sources.push({ ...source, startTime: clip.startTime });
    for (const take of takes ?? []) collect(take, depth + 1);
  };
  collect(clip);
  return { id: crypto.randomUUID(), name: clip.name, startTime: clip.startTime,
    duration: Math.max(...sources.map(source => source.duration)), original: copyCompData(clip), sources,
    regions: [{ id: crypto.randomUUID(), source: 0, start: 0, end: sources[0].duration }],
    crossfadeMs: 5, clipIds: [clip.id], fingerprint: compFingerprint([clip]) };
}

/** A swipe replaces only its covered range; short takes cannot overwrite a
 * later passage with silence. Untouched regions and their identities survive. */
export function swipeTakeComp(comp: TakeComp, source: number, a: number, b: number): TakeComp {
  if (!Number.isInteger(source) || !comp.sources[source] || !Number.isFinite(a) || !Number.isFinite(b)) return comp;
  const start = Math.max(0, Math.min(a, b)), end = Math.min(comp.duration, comp.sources[source].duration, Math.max(a, b));
  if (end - start <= EPS) return comp;
  const next: TakeCompRegion[] = [];
  for (const region of comp.regions) {
    if (region.end <= start || region.start >= end) next.push({ ...region });
    else {
      if (region.start < start) next.push({ ...region, end: start });
      if (region.end > end) next.push({ ...region, id: crypto.randomUUID(), start: end });
    }
  }
  next.push({ id: crypto.randomUUID(), source, start, end });
  next.sort((left, right) => left.start - right.start);
  const merged: TakeCompRegion[] = [];
  for (const region of next) {
    const previous = merged[merged.length - 1];
    if (previous && previous.source === region.source && Math.abs(previous.end - region.start) <= EPS) previous.end = region.end;
    else merged.push(region);
  }
  if (JSON.stringify(merged.map(({ source: lane, start: left, end: right }) => [lane, left, right]))
    === JSON.stringify(comp.regions.map(({ source: lane, start: left, end: right }) => [lane, left, right]))) return comp;
  return { ...comp, regions: merged };
}

/** Ordinary timeline clips are the playback/export contract. The retained
 * source bank is editing metadata, never a second audio rendering path. */
export function materializeTakeComp(comp: TakeComp): AudioClip[] {
  const starts = comp.regions.map(region => region.start), ends = comp.regions.map(region => region.end);
  for (let i = 1; i < comp.regions.length; ++i) {
    const left = comp.regions[i - 1], right = comp.regions[i];
    if (Math.abs(left.end - right.start) > EPS) continue;
    const half = comp.crossfadeMs / 2000;
    const before = Math.min(half, (left.end - left.start) / 2, right.start);
    const after = Math.min(half, (right.end - right.start) / 2, Math.max(0, comp.sources[left.source].duration - left.end));
    starts[i] -= before;
    ends[i - 1] += after;
  }
  let clips = comp.regions.map((region, index) => {
    const source = comp.sources[region.source], start = starts[index], end = ends[index];
    const envelopeTimes = new Set([start, end, ...(source.gainEnvelope ?? []).map(point => point.time).filter(time => time > start && time < end)]);
    const gainEnvelope = [...envelopeTimes].sort((a, b) => a - b).map(time => ({ time: time - start, gain: interpolateClipGain(source.gainEnvelope, time) }));
    const layers = (windowCrossfadeLayers(source.crossfadeLayers, start, end - start) ?? []).map(layer => ({ ...layer,
      id: `${comp.id}:${region.id}:source:${layer.id}`, memberClipIds: [`${comp.id}:${region.id}`] }));
    if (source.fadeIn > 0 || source.fadeOut > 0) {
      const fadeIn = Math.max(0, Math.min(source.duration, source.fadeIn));
      const fadeOut = Math.max(0, Math.min(source.duration, source.fadeOut));
      layers.push({ id: `${comp.id}:source-fades:${region.id}`, memberClipIds: [`${comp.id}:${region.id}`], offset: start,
        settings: {}, points: sampleGain(time => (fadeIn > 0 ? fadeCurve(time / fadeIn, source.fadeInShape ?? 0) : 1)
          * (fadeOut > 0 ? fadeCurve((source.duration - time) / fadeOut, source.fadeOutShape ?? 0) : 1),
        [0, fadeIn, source.duration - fadeOut, source.duration]) });
    }
    return { ...copyCompData(source), id: `${comp.id}:${region.id}`, compSessionId: comp.id,
      name: `${comp.name} · ${source.name}`, startTime: comp.startTime + start, duration: end - start,
      offset: source.offset + start, pitchCorrectionSourceOffset: source.pitchCorrectionSourceOffset === undefined ? undefined : source.pitchCorrectionSourceOffset + start,
      fadeIn: 0, fadeOut: 0, gainEnvelope, crossfadeLayers: layers, takes: undefined, activeTakeIndex: undefined,
      groupId: `comp:${comp.id}` };
  });
  if (clips.length > 1 && comp.crossfadeMs > 0) {
    const plan = planClipCrossfades(clips, { fadeInShape: 0, fadeOutShape: 0, transitionLength: comp.crossfadeMs / 1000 });
    if (plan) clips = clips.map(clip => ({ ...clip, crossfadeLayers: [...(clip.crossfadeLayers ?? []), ...(plan.layers.has(clip.id) ? [plan.layers.get(clip.id)!] : [])] }));
  }
  return clips;
}

export function compFingerprint(clips: readonly AudioClip[]): string {
  return JSON.stringify([...clips].sort((a, b) => a.id.localeCompare(b.id)).map(clip => [clip.id, clip.filePath,
    clip.startTime, clip.duration, clip.offset, clip.volumeDB, clip.fadeIn, clip.fadeOut, clip.fadeInShape ?? 0, clip.fadeOutShape ?? 0,
    clip.muted ?? false, clip.locked ?? false, clip.pitchCorrectionSourceFilePath ?? "", clip.pitchCorrectionSourceOffset ?? 0,
    clip.gainEnvelope ?? [], clip.crossfadeLayers ?? [], clip.name, clip.color, clip.groupId ?? "", clip.freeY ?? 0,
    clip.playbackRate ?? 1, clip.pitchSemitones ?? 0, clip.reversed ?? false, clip.originalFilePath ?? "", clip.sourceLength ?? 0, clip.takes ?? []]));
}

export function compIsCurrent(track: Track, comp: TakeComp): boolean {
  const ids = new Set(comp.clipIds), pieces = track.clips.filter(clip => ids.has(clip.id));
  return pieces.length === ids.size && compFingerprint(pieces) === comp.fingerprint;
}

export function takeCompForClip(track: Track, clipId: string): TakeComp | undefined {
  return track.takeComps?.find(comp => comp.clipIds.includes(clipId));
}

/** Include hidden source banks in cleanup/missing-media inspection. */
export function trackAudioSources(track: Track): AudioClip[] {
  const result: AudioClip[] = [];
  const visit = (clip: AudioClip) => {
    result.push(clip);
    if (clip.warp) visit(clip.warp.original);
    for (const take of clip.takes ?? []) visit(take);
  };
  for (const clip of track.clips) visit(clip);
  for (const clip of track.frozenOriginalClips ?? []) visit(clip);
  for (const lane of track.takes ?? []) for (const clip of lane) visit(clip);
  for (const comp of track.takeComps ?? []) { visit(comp.original); for (const source of comp.sources) visit(source); }
  return result;
}

export function relinkTrackAudio(track: Track, oldPath: string, path: string): Track {
  return relinkTrackAudioPaths(track, value => value === oldPath ? path : value);
}

/** Resolve every reference against the original document, so swaps never cascade. */
export function relinkAudioClipPaths(clip: AudioClip, resolve: (path: string) => string, sampleRate?: (path:string)=>number|undefined): AudioClip {
    const map = (source: AudioClip) => relinkAudioClipPaths(source, resolve, sampleRate);
    const next: AudioClip = { ...clip,
      ...(clip.linkedVideo ? { linkedVideo: { ...clip.linkedVideo, filePath: resolve(clip.linkedVideo.filePath) } } : {}),
    filePath: resolve(clip.filePath),
    sampleRate: sampleRate?.(clip.filePath) ?? clip.sampleRate,
    pitchCorrectionSourceFilePath: clip.pitchCorrectionSourceFilePath ? resolve(clip.pitchCorrectionSourceFilePath) : clip.pitchCorrectionSourceFilePath,
    originalFilePath: clip.originalFilePath ? resolve(clip.originalFilePath) : clip.originalFilePath,
    takes: clip.takes?.map(map) };
    if (clip.warp) next.warp = { ...clip.warp, original: map(clip.warp.original),
      renderedFile: clip.warp.renderedFile ? resolve(clip.warp.renderedFile) : clip.warp.renderedFile };
    if (clip.launcherStretch) next.launcherStretch = { ...clip.launcherStretch, source: map(clip.launcherStretch.source) };
    if (next.warp && warpIsCurrent(clip)) next.warp.fingerprint = warpFingerprint(next);
    if (clip.pitchSession?.sourceRevision === pitchSessionSourceRevision(clip))
      next.pitchSession = { ...clip.pitchSession, sourceRevision: pitchSessionSourceRevision(next) };
    return next;
}

export function relinkTrackAudioPaths(track: Track, resolve: (path: string) => string, sampleRate?: (path:string)=>number|undefined): Track {
  const map = (clip: AudioClip) => relinkAudioClipPaths(clip, resolve, sampleRate);
  const clips = track.clips.map(map);
  return { ...track, clips, freezeFilePath:track.freezeFilePath ? resolve(track.freezeFilePath) : track.freezeFilePath,
    samplerSamplePath:track.samplerSamplePath ? resolve(track.samplerSamplePath) : track.samplerSamplePath,
    samplerSourceType:track.samplerSamplePath && resolve(track.samplerSamplePath)!==track.samplerSamplePath ? (/\.sf2$/i.test(resolve(track.samplerSamplePath))?"soundfont":"audio") : track.samplerSourceType,
    frozenOriginalClips:track.frozenOriginalClips?.map(map), takes: track.takes.map(lane => lane.map(map)), takeComps: track.takeComps?.map(comp => ({ ...comp,
    original: map(comp.original), sources: comp.sources.map(map),
    fingerprint: compIsCurrent(track, comp) ? compFingerprint(clips.filter(clip => comp.clipIds.includes(clip.id))) : comp.fingerprint })) };
}

export function duplicateTrackCompData(original: Track, duplicate: Track): Track {
  const ids = new Map(original.clips.map((clip, index) => [clip.id, duplicate.clips[index]?.id]));
  const comps = original.takeComps?.map(comp => ({ ...copyCompData(comp), id: crypto.randomUUID(),
    original: { ...copyCompData(comp.original), id: crypto.randomUUID() }, clipIds: comp.clipIds.map(id => ids.get(id)).filter((id): id is string => !!id) }));
  const clips = duplicate.clips.map(clip => {
    const comp = comps?.find(comp => comp.clipIds.includes(clip.id));
    return comp ? { ...clip, compSessionId: comp.flattened ? undefined : comp.id, groupId: comp.flattened ? clip.groupId : `comp:${comp.id}` } : clip;
  });
  const expanded = original.takeComps?.find(comp => comp.original.id === original.takeLaneClipId);
  return { ...duplicate, clips, takeLaneClipId: expanded ? comps?.find(comp => comp.clipIds.some(id => ids.get(expanded.clipIds[0]) === id))?.original.id
    : original.takeLaneClipId ? ids.get(original.takeLaneClipId) : undefined,
    takeComps: comps?.filter(comp => comp.clipIds.length > 0).map(comp => ({ ...comp,
    fingerprint: compFingerprint(clips.filter(clip => comp.clipIds.includes(clip.id))) })) };
}

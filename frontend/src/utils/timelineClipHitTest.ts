import {
  getTimelineRowMetrics,
  type AudioClip,
  type MIDIClip,
  type Track,
} from "../store/useDAWStore";
import { findLastTimelineClip, queryTimelineClips } from "./timelineClipIndex";

export interface TimelineClipHit {
  clipId: string;
  trackId: string;
  trackIndex: number;
  kind: "audio" | "midi";
  edge: "left" | "right" | "body";
  x: number;
  y: number;
  width: number;
  height: number;
  clip: AudioClip | MIDIClip;
}

interface BuildTimelineClipHitMapArgs {
  tracks: Track[];
  trackYs: number[];
  trackHeight: number;
  pixelsPerSecond: number;
  scrollX: number;
  viewport?: { width: number; top: number; height: number };
}

export function buildTimelineClipHitMap({
  tracks,
  trackYs,
  trackHeight,
  pixelsPerSecond,
  scrollX,
  viewport,
}: BuildTimelineClipHitMapArgs): TimelineClipHit[] {
  const hits: TimelineClipHit[] = [];

  tracks.forEach((track, trackIndex) => {
    const rowMetrics = getTimelineRowMetrics(track, trackHeight);
    const y = (trackYs[trackIndex] ?? 0) + rowMetrics.clipInsetY;
    const height = rowMetrics.clipHeight;
    if (viewport && (y + height < viewport.top || y > viewport.top + viewport.height)) return;
    const visible = <T extends AudioClip | MIDIClip>(clips: T[]) => viewport
      ? queryTimelineClips(clips, scrollX / pixelsPerSecond, (scrollX + viewport.width) / pixelsPerSecond) : clips;

    for (const clip of visible(track.clips)) {
      hits.push({
        clipId: clip.id,
        trackId: track.id,
        trackIndex,
        kind: "audio",
        edge: "body",
        x: clip.startTime * pixelsPerSecond - scrollX,
        y,
        width: Math.max(0, clip.duration * pixelsPerSecond),
        height,
        clip,
      });
    }

    for (const clip of visible(track.midiClips)) {
      hits.push({
        clipId: clip.id,
        trackId: track.id,
        trackIndex,
        kind: "midi",
        edge: "body",
        x: clip.startTime * pixelsPerSecond - scrollX,
        y,
        width: Math.max(0, clip.duration * pixelsPerSecond),
        height,
        clip,
      });
    }
  });

  return hits;
}

export function findTimelineClipHit(
  hits: TimelineClipHit[],
  stageX: number,
  stageY: number,
  edgeThreshold = 8,
): TimelineClipHit | null {
  for (let index = hits.length - 1; index >= 0; index -= 1) {
    const hit = hits[index];
    if (
      stageX >= hit.x
      && stageX <= hit.x + hit.width
      && stageY >= hit.y
      && stageY <= hit.y + hit.height
    ) {
      const relativeX = stageX - hit.x;
      return {
        ...hit,
        edge: relativeX < edgeThreshold
          ? "left"
          : relativeX > hit.width - edgeThreshold
            ? "right"
            : "body",
      };
    }
  }

  return null;
}

/** One clearable owner holds committed geometry. Scroll/paint updates don't
 * materialize a hit object for every visible clip; pointer queries create one. */
export class TimelineClipHitIndex {
  private view?: BuildTimelineClipHitMapArgs;
  update(view: BuildTimelineClipHitMapArgs) { this.view = view; }
  clear() { this.view = undefined; }
  find(stageX: number, stageY: number, edgeThreshold = 8): TimelineClipHit | null {
    const view = this.view;
    if (!view || !Number.isFinite(stageX) || !Number.isFinite(stageY) || view.pixelsPerSecond <= 0) return null;
    const { tracks, trackYs, trackHeight, pixelsPerSecond, scrollX, viewport } = view;
    const start = viewport ? scrollX / pixelsPerSecond : -Infinity;
    const end = viewport ? (scrollX + viewport.width) / pixelsPerSecond : Infinity;
    for (let trackIndex = tracks.length - 1; trackIndex >= 0; trackIndex--) {
      const track = tracks[trackIndex], top = trackYs[trackIndex] ?? 0;
      if (top > stageY) continue;
      const metrics = getTimelineRowMetrics(track, trackHeight);
      const y = top + metrics.clipInsetY, height = metrics.clipHeight;
      if (stageY < y || stageY > y + height
        || (viewport && (y + height < viewport.top || y > viewport.top + viewport.height))) continue;
      const accepts = (clip: AudioClip | MIDIClip) => {
        const x = clip.startTime * pixelsPerSecond - scrollX;
        return stageX >= x && stageX <= x + Math.max(0, clip.duration * pixelsPerSecond);
      };
      const last = <T extends AudioClip | MIDIClip>(clips: T[]): T | undefined => {
        if (viewport) return findLastTimelineClip(clips, start, end, accepts);
        for (let i = clips.length - 1; i >= 0; i--) if (accepts(clips[i])) return clips[i];
        return undefined;
      };
      const midi = last(track.midiClips);
      const clip = midi ?? last(track.clips);
      if (!clip) continue;
      const x = clip.startTime * pixelsPerSecond - scrollX, width = Math.max(0, clip.duration * pixelsPerSecond);
      // Test in pixels as before, including floating-point boundary rounding.
      if (stageX < x || stageX > x + width) continue;
      const relativeX = stageX - x;
      return { clipId: clip.id, trackId: track.id, trackIndex, kind: midi ? "midi" : "audio",
        edge: relativeX < edgeThreshold ? "left" : relativeX > width - edgeThreshold ? "right" : "body",
        x, y, width, height, clip };
    }
    return null;
  }
}

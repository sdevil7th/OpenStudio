import type { PortableProject } from "./portableProject";

interface VerifiedAudio {
  sampleRate: number;
  frameCount: number;
}

/** A whole-track render of the current revision, including inserts and their tails. */
interface PostInsertPrint {
  filePath: string;
  startTime: number;
  stage: "postInsert";
}

export interface PlaybackSources {
  /** Only media resolved and verified by the host. Document paths are opaque lookup keys. */
  media: ReadonlyMap<string, VerifiedAudio>;
  /** Include a track only if the host can reproduce its full processing chain. */
  supportedTracks: ReadonlySet<string>;
  /** Require a verified match to this project revision before supplying a print. */
  prints: ReadonlyMap<string, PostInsertPrint>;
}

interface AudioSource {
  filePath: string;
  startTime: number;
  sourceStartFrame: number;
  sourceEndFrame: number;
  sampleRate: number;
}

type PlaybackSelection =
  | { kind: "original"; clips: ReadonlyMap<string, AudioSource> }
  | { kind: "print"; audio: AudioSource }
  | { kind: "missing"; reason: "source" | "processing" };

/**
 * Select media only. Replace the previous plan as a unit on reopen or relink.
 * Never register a second voice for retained takes, alternate prints or comp banks.
 * The host remains responsible for timing, MIDI, gain, automation and routing.
 */
export function planPortablePlayback(
  project: PortableProject, sources: PlaybackSources,
): ReadonlyMap<string, PlaybackSelection> {
  const result = new Map<string, PlaybackSelection>();
  for (const track of project.data.tracks) {
    const trackId = track.id;
    const supported = sources.supportedTracks.has(trackId);
    const original = new Map<string, AudioSource>();
    let complete = supported;
    if (supported) {
      for (const clip of track.clips ?? []) {
        if (clip.muted === true) continue;
        if (typeof clip.filePath !== "string") {
          complete = false;
          break;
        }
        const asset = sources.media.get(clip.filePath);
        if (!asset || (clip.sampleRate !== undefined && clip.sampleRate !== asset.sampleRate)) {
          complete = false;
          break;
        }
        const sourceStartFrame = Math.round((clip.offset ?? 0) * asset.sampleRate);
        const sourceEndFrame = Math.round(((clip.offset ?? 0) + clip.duration) * asset.sampleRate);
        if (sourceEndFrame > asset.frameCount || sourceEndFrame <= sourceStartFrame) {
          complete = false;
          break;
        }
        original.set(clip.id, {
          filePath: clip.filePath, startTime: clip.startTime,
          sourceStartFrame, sourceEndFrame, sampleRate: asset.sampleRate,
        });
      }
    }
    if (complete) {
      result.set(trackId, { kind: "original", clips: original });
      continue;
    }

    const print = sources.prints.get(trackId);
    const asset = print && sources.media.get(print.filePath);
    if (print?.stage === "postInsert" && asset && asset.frameCount > 0 &&
        Number.isFinite(print.startTime) && print.startTime >= 0) {
      result.set(trackId, { kind: "print", audio: {
        filePath: print.filePath, startTime: print.startTime, sampleRate: asset.sampleRate,
        sourceStartFrame: 0, sourceEndFrame: asset.frameCount,
      } });
    } else {
      result.set(trackId, { kind: "missing", reason: supported ? "source" : "processing" });
    }
  }
  return result;
}

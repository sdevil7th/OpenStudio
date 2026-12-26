import { rebaseStemRecord } from "./stemWorkflow";
import type { DAWState, Track } from "../store/useDAWStore";
import { relinkAudioClipPaths, relinkTrackAudioPaths } from "./takeComp";
import { sourceClipIdentity } from "./sourceClipIdentity";
import type { LinkedVideo } from "./linkedVideo";

export const PROJECT_MEDIA_FIELDS = new Set([
  "filePath",
  "originalFilePath",
  "pitchCorrectionSourceFilePath",
  "renderedFile",
  "freezeFilePath",
  "samplerSamplePath",
  "metronomeClickPath",
  "metronomeAccentPath",
]);
export interface ProjectMediaUse {
  trackId?: string;
  clipId?: string;
  label: string;
  field: string;
  path: string;
  requiredEnd?: number;
  linkedKind?: "linked-picture" | "linked-audio";
  linkedSource?: LinkedVideo;
}
export interface ProjectMediaItem {
  key: string;
  path: string;
  name: string;
  uses: ProjectMediaUse[];
}
export type MediaDocument = Pick<
  DAWState,
  "tracks" | "clipLauncher" | "metronomeClickPath" | "metronomeAccentPath"
> & Partial<Pick<DAWState, "aiGenerationHistory" | "stemSeparations" | "productionDocument">>;
export function mediaPathKey(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return /^(?:[a-z]:\/|\/\/)/i.test(normalized)
    ? normalized.toLowerCase()
    : normalized;
}
export function projectMediaInventory(
  document: MediaDocument,
): ProjectMediaItem[] {
  const items = new Map<string, ProjectMediaItem>();
  const visit = (
    value: unknown,
    owner: { trackId?: string; clipId?: string; label: string },
    depth = 0,
    picture?: LinkedVideo,
  ) => {
    if (depth > 48 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, owner, depth + 1));
      return;
    }
    const record = value as Record<string, unknown>;
    const context = {
      ...owner,
      ...(typeof record.id === "string" && typeof record.filePath === "string"
        ? { clipId: record.id }
        : {}),
      ...(typeof record.name === "string" ? { label: record.name } : {}),
    };
    for (const [field, child] of Object.entries(record)) {
      if (
        PROJECT_MEDIA_FIELDS.has(field) &&
        typeof child === "string" &&
        child &&
        !child.startsWith("builtin:")
      ) {
        const key = mediaPathKey(child),
          item = items.get(key) ?? {
            key,
            path: child,
            name: child.split(/[/\\]/).pop() || child,
            uses: [],
          };
        const requiredEnd =
          (field === "filePath" || field === "pitchCorrectionSourceFilePath") &&
          typeof record.duration === "number" &&
          Number.isFinite(record.duration)
            ? Math.max(
                0,
                field === "pitchCorrectionSourceFilePath" && typeof record.pitchCorrectionSourceOffset === "number"
                  ? record.pitchCorrectionSourceOffset
                  : typeof record.offset === "number" ? record.offset : 0,
              ) + record.duration
            : undefined;
        const linkedSource = field === "filePath" ? picture ?? record.linkedVideo as LinkedVideo | undefined : undefined;
        item.uses.push({ ...context, field, path: child, requiredEnd, ...(linkedSource ? {
          linkedKind: picture ? "linked-picture" as const : "linked-audio" as const, linkedSource
        } : {}) });
        items.set(key, item);
      } else if (typeof child === "object") visit(child, context, depth + 1, field==="linkedVideo" ? child as LinkedVideo : undefined);
    }
  };
  document.tracks.forEach((track) =>
    visit(track, { trackId: track.id, label: track.name }),
  );
  visit(document.clipLauncher, { label: "Clip launcher" });
  visit(document.stemSeparations, { label: "Stem separation" });
  visit(document.productionDocument, { label: "Lyrics / video reference" });
  for (const entry of document.aiGenerationHistory ?? []) {
    visit(entry.artifact, { trackId: entry.trackId, label: `AI candidate: ${entry.label}` });
    const source = entry.params.source;
    visit(source && typeof source === "object" && !Array.isArray(source)
      ? { ...source, duration: (source as Record<string, unknown>).clipDuration, offset: (source as Record<string, unknown>).clipOffset } : source,
      { trackId: entry.trackId, label: `AI request source: ${entry.label}` });
  }
  visit(
    {
      metronomeClickPath: document.metronomeClickPath,
      metronomeAccentPath: document.metronomeAccentPath,
    },
    { label: "Metronome" },
  );
  return [...items.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path),
  );
}
export function relinkMediaDocument(
  document: MediaDocument,
  mappings: ReadonlyArray<{
    originalPath: string;
    newPath: string;
    sampleRate?: number;
    pictureIdentity?: Pick<LinkedVideo,"sourceSha256"|"sourceBytes"|"sourceModified">;
  }>,
  exact = false,
): MediaDocument {
  const identity = exact ? (path: string) => path : mediaPathKey;
  const replacements = new Map(
    mappings.map((mapping) => [
      identity(mapping.originalPath),
      mapping.newPath,
    ]),
  );
  const resolve = (path: string) => replacements.get(identity(path)) ?? path;
  const pictures=new Map(mappings.filter(m=>m.pictureIdentity).map(m=>[identity(m.originalPath),m.pictureIdentity!]));
  const tracks = document.tracks.map(track => {
    const rebased=relinkTrackAudioPaths(track, resolve, path => mappings.find(mapping => identity(mapping.originalPath) === identity(path))?.sampleRate);
    if(!pictures.size || !track.linkedVideoOwner)return rebased;
    return {...rebased,clips:rebased.clips.map((c,i)=>{
      const old=track.clips[i]?.linkedVideo,info=old&&pictures.get(identity(old.filePath));
      return info && c.linkedVideo ? {...c,linkedVideo:{...c.linkedVideo,...info}} : c;
    })};
  });
  return {
    tracks,
    ...(document.productionDocument ? { productionDocument: { ...document.productionDocument,
      voices: document.productionDocument.voices.map(v => ({ ...v, filePath: resolve(v.filePath) })),
      video: document.productionDocument.video ? { ...document.productionDocument.video, filePath: resolve(document.productionDocument.video.filePath) } : null } } : {}),
    ...(document.stemSeparations ? { stemSeparations: document.stemSeparations.map(r => rebaseStemRecord(r, resolve)) } : {}),
    ...(document.aiGenerationHistory ? { aiGenerationHistory: document.aiGenerationHistory.map(entry => {
      const oldSource = document.tracks.find(track => track.id === entry.trackId)?.clips.find(clip => clip.id === entry.sourceClipId);
      const newSource = tracks.find(track => track.id === entry.trackId)?.clips.find(clip => clip.id === entry.sourceClipId);
      const source = entry.params.source;
      const requestSource = source && typeof source === "object" && !Array.isArray(source) ? source as Record<string, unknown> : undefined;
      return { ...entry,
        artifact: entry.artifact ? { ...entry.artifact, filePath: resolve(entry.artifact.filePath), sampleRate: mappings.find(mapping => identity(mapping.originalPath) === identity(entry.artifact!.filePath))?.sampleRate ?? entry.artifact.sampleRate } : undefined,
        sourceIdentity: oldSource && newSource && entry.sourceIdentity === sourceClipIdentity(oldSource) ? sourceClipIdentity(newSource) : entry.sourceIdentity,
        params: requestSource && typeof requestSource.filePath === "string" ? { ...entry.params, source: { ...requestSource, filePath: resolve(requestSource.filePath) } } : entry.params,
      };
    }) } : {}),
    clipLauncher: {
      ...document.clipLauncher,
      slots: document.clipLauncher.slots.map((row) =>
        row.map((slot) =>
          slot && slot.kind !== "midi"
            ? {
                ...slot,
                clip: relinkAudioClipPaths(slot.clip, resolve, path =>
                  mappings.find(mapping => identity(mapping.originalPath) === identity(path))?.sampleRate),
              }
            : slot,
        ),
      ),
    },
    metronomeClickPath: resolve(document.metronomeClickPath),
    metronomeAccentPath: resolve(document.metronomeAccentPath),
  };
}
export function trackMatchesSearch(track: Track, query: string): boolean {
  const text = [
    track.name,
    track.type,
    track.notes,
    track.id,
    ...track.clips.map((clip) => clip.name),
    ...track.midiClips.map((clip) => clip.name),
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** Rebase only fingerprints which matched the original paths. Stale edits stay stale. */
export function restoreCollectedMediaDocument(
  document: MediaDocument,
  value: unknown,
): MediaDocument {
  if (!Array.isArray(value) || value.length > 10000)
    throw new Error("Invalid collected media identities.");
  const mappings = value.map((item) => {
    if (
      !item ||
      typeof item.originalPath !== "string" ||
      !item.originalPath ||
      typeof item.newPath !== "string" ||
      !item.newPath
    )
      throw new Error("Invalid collected media identity.");
    return {
      originalPath: item.originalPath as string,
      newPath: item.newPath as string,
    };
  });
  if (
    new Set(mappings.map((item) => mediaPathKey(item.newPath))).size !==
    mappings.length
  )
    throw new Error("Duplicate collected media identities.");
  const original = relinkMediaDocument(
    document,
    mappings.map((item) => ({
      originalPath: item.newPath,
      newPath: item.originalPath,
    })),
    true,
  );
  return relinkMediaDocument(original, mappings, true);
}

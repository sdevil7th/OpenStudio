import type { AudioClip } from "../store/useDAWStore";

export const STEM_NAMES = ["Vocals", "Drums", "Bass", "Guitar", "Piano", "Other"] as const;
export type StemName = typeof STEM_NAMES[number];
export const STEM_COLORS: Record<StemName, string> = { Vocals: "#ec4899", Drums: "#f97316", Bass: "#3b82f6", Guitar: "#a855f7", Piano: "#06b6d4", Other: "#22c55e" };
export interface StemOptions {
  accelerationMode: "auto" | "cpu-only"; chunkDuration: 0 | 30;
  memoryMode: "automatic" | "streaming-preview"; performanceMode: "standard" | "qualified-fast";
}
export const DEFAULT_STEM_OPTIONS: StemOptions = { accelerationMode: "auto", chunkDuration: 0, memoryMode: "automatic", performanceMode: "standard" };
export interface StemSource { trackId: string; clipId: string; name: string; filePath: string; offset: number; duration: number; startTime: number; identity: string; }
export interface StemFile { name: StemName; filePath: string; duration?: number; sampleRate?: number; }
export interface StemPlacement { name: StemName; trackId: string; clipId: string; }
export interface StemRecord {
  version: 1; id: string; requestId: string; projectId: string; createdAt: number; updatedAt: number;
  source: StemSource; requested: StemName[]; options: StemOptions;
  status: "queued" | "running" | "uncertain" | "ready" | "failed" | "cancelled" | "interrupted";
  files: StemFile[]; placements: StemPlacement[]; error?: string; backend?: string;
}
export const stemSourceIdentity = (clip: Pick<AudioClip, "filePath" | "offset" | "duration" | "startTime" | "reversed" | "playbackRate" | "pitchSemitones" | "activeTakeIndex">) =>
  JSON.stringify([clip.filePath, clip.offset, clip.duration, clip.startTime, clip.reversed ?? false, clip.playbackRate ?? 1, clip.pitchSemitones ?? 0, clip.activeTakeIndex ?? 0]);
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 32768): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const number = (v: unknown, min = 0, max = 1e9): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
export function parseStemNames(v: unknown): StemName[] {
  if (!Array.isArray(v) || !v.length || v.length > 6 || new Set(v).size !== v.length || v.some(n => !STEM_NAMES.includes(n))) throw new Error("Choose 1–6 distinct supported stems.");
  return STEM_NAMES.filter(n => v.includes(n));
}
export function parseStemOptions(v: unknown): StemOptions {
  if (!object(v) || !["auto", "cpu-only"].includes(v.accelerationMode) || ![0, 30].includes(v.chunkDuration)
    || !["automatic", "streaming-preview"].includes(v.memoryMode) || !["standard", "qualified-fast"].includes(v.performanceMode)) throw new Error("Invalid stem processing options.");
  return { accelerationMode: v.accelerationMode, chunkDuration: v.chunkDuration, memoryMode: v.memoryMode, performanceMode: v.performanceMode };
}
export function parseStemFiles(v: unknown, names: StemName[]): StemFile[] {
  if (!Array.isArray(v) || v.length !== names.length || new Set(v.map(f => f?.name)).size !== v.length
    || new Set(v.map(f => f?.filePath)).size !== v.length) throw new Error("Separation did not return exactly the requested stem files.");
  return names.map(name => {
    const f = v.find(f => f?.name === name);
    if (!object(f) || !text(f.filePath) || (f.duration !== undefined && !number(f.duration, .000001))
      || (f.sampleRate !== undefined && !number(f.sampleRate, 8000, 768000))) throw new Error("A stem file has invalid audio metadata.");
    return { name, filePath: f.filePath, ...(f.duration !== undefined ? { duration: f.duration } : {}), ...(f.sampleRate !== undefined ? { sampleRate: f.sampleRate } : {}) };
  });
}
export function parseStemHistory(v: unknown, restoring = false): StemRecord[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 64 || new TextEncoder().encode(JSON.stringify(v)).length > 1024 * 1024) throw new Error("Stem history is invalid or exceeds its size limit.");
  const ids = new Set<string>();
  return v.map(r => {
    if (!object(r) || r.version !== 1 || !text(r.id, 256) || ids.has(r.id) || !text(r.requestId, 128) || !text(r.projectId, 128)
      || !number(r.createdAt, 0, 1e15) || !number(r.updatedAt, 0, 1e15) || !object(r.source)
      || !["trackId", "clipId", "name", "filePath", "identity"].every(k => text(r.source[k]))
      || !number(r.source.offset) || !number(r.source.duration, .000001) || !number(r.source.startTime)
      || !["queued", "running", "uncertain", "ready", "failed", "cancelled", "interrupted"].includes(r.status)
      || !Array.isArray(r.placements) || r.placements.length > 6) throw new Error("Invalid stem request record.");
    ids.add(r.id);
    const requested = parseStemNames(r.requested), options = parseStemOptions(r.options);
    if (!Array.isArray(r.files)) throw new Error("Invalid stem files.");
    const files = r.files.length ? parseStemFiles(r.files, requested) : [];
    if (r.status === "ready" && !files.length) throw new Error("A completed stem request is missing its files.");
    const seen = new Set<string>();
    const placements = r.placements.map((p: unknown): StemPlacement => {
      if (!object(p) || !requested.includes(p.name) || seen.has(p.name) || !text(p.trackId, 1024) || !text(p.clipId, 1024)) throw new Error("Invalid stem placement.");
      seen.add(p.name); return { name: p.name, trackId: p.trackId, clipId: p.clipId };
    });
    const source = r.source;
    return { version: 1, id: r.id, requestId: r.requestId, projectId: r.projectId, createdAt: r.createdAt, updatedAt: r.updatedAt,
      source: { trackId: source.trackId, clipId: source.clipId, name: source.name, filePath: source.filePath, offset: source.offset,
        duration: source.duration, startTime: source.startTime, identity: source.identity }, requested, options, files, placements,
      status: restoring && ["queued", "running", "uncertain"].includes(r.status) ? "interrupted" : r.status,
      ...(typeof r.error === "string" ? { error: r.error.slice(0, 8192) } : {}), ...(typeof r.backend === "string" ? { backend: r.backend.slice(0, 128) } : {}) };
  });
}
export function rebaseStemRecord(record: StemRecord, resolve: (path: string) => string): StemRecord {
  let identity = record.source.identity;
  try {
    const fields = JSON.parse(identity);
    if (Array.isArray(fields) && fields.length === 8 && fields[0] === record.source.filePath) { fields[0] = resolve(fields[0]); identity = JSON.stringify(fields); }
  } catch { /* A stale identity is never repaired by relinking. */ }
  return { ...record, source: { ...record.source, filePath: resolve(record.source.filePath), identity },
    files: record.files.map(f => ({ ...f, filePath: resolve(f.filePath) })) };
}

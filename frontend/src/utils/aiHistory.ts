import type { AIGenerationProgress, WorkRecoveryEntry } from "../services/NativeBridge";
import { ACE_MUSIC_FLASH_MODEL_ID, getAIWorkflow } from "../data/aiWorkflows";

export function aiCandidateLabel(modelId: string, workflowId: string, seed: unknown) {
  const title = modelId === ACE_MUSIC_FLASH_MODEL_ID ? getAIWorkflow(workflowId, modelId).label : workflowId;
  return `${title} · seed ${seed ?? "unknown"}`;
}

export type AIHistoryStatus = "queued" | "running" | "completed" | "cancelled" | "failed" | "interrupted";
export interface AIHistoryRecord {
  id: string;
  projectId: string;
  createdAt: number;
  updatedAt: number;
  label: string;
  notes: string;
  favorite: boolean;
  status: AIHistoryStatus;
  modelId: string;
  workflowId: string;
  params: Record<string, unknown>;
  trackId: string;
  startTime: number;
  sourceClipId?: string;
  sourceIdentity?: string;
  extensionDuration?: number;
  requestId?: string;
  error?: string;
  artifact?: { filePath: string; originalPath: string; duration?: number; sampleRate?: number };
  provenance?: Record<string, unknown>;
}
export const MAX_AI_HISTORY = 1000;
export function recordedAISeed(value: unknown): number | undefined {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return undefined;
  const seed = Number(value);
  return Number.isSafeInteger(seed) && seed >= 0 ? seed : undefined;
}
const statuses = new Set<AIHistoryStatus>(["queued", "running", "completed", "cancelled", "failed", "interrupted"]);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 4096): value is string => typeof value === "string" && value.length <= max;
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
function safeJSON(value: unknown, depth = 0): void {
  if (depth > 32 || (typeof value === "number" && !Number.isFinite(value))) throw new Error("Invalid AI history JSON");
  if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Unsafe AI history property");
    safeJSON(child, depth + 1);
  }
}
export function parseAIHistory(value: unknown): AIHistoryRecord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_AI_HISTORY) throw new Error("Invalid AI history or history limit exceeded");
  const ids = new Set<string>();
  for (const item of value) {
    safeJSON(item);
    if (!record(item) || !text(item.id, 256) || !item.id || ids.has(item.id) || !text(item.projectId, 256)
      || !text(item.label, 160) || !text(item.notes, 8192) || typeof item.favorite !== "boolean"
      || !statuses.has(item.status as AIHistoryStatus) || !text(item.modelId, 256) || !text(item.workflowId, 256)
      || !text(item.trackId, 256) || !number(item.startTime) || !number(item.createdAt) || !number(item.updatedAt)
      || !record(item.params) || JSON.stringify(item.params).length > 256 * 1024)
      throw new Error("Invalid AI history record");
    for (const key of ["sourceClipId", "sourceIdentity", "requestId", "error"])
      if (item[key] !== undefined && !text(item[key], key === "error" ? 8192 : 16384)) throw new Error("Invalid AI history provenance");
    if (item.extensionDuration !== undefined && !number(item.extensionDuration)) throw new Error("Invalid AI extension duration");
    if (item.provenance !== undefined && (!record(item.provenance) || JSON.stringify(item.provenance).length > 256 * 1024)) throw new Error("Invalid AI runtime provenance");
    if (item.artifact !== undefined) {
      const artifact = item.artifact;
      if (!record(artifact) || !text(artifact.filePath, 32768) || !artifact.filePath || !text(artifact.originalPath, 32768)
        || ["duration", "sampleRate"].some(key => artifact[key] !== undefined && !number(artifact[key]))) throw new Error("Invalid AI candidate artifact");
    }
    ids.add(item.id);
  }
  return structuredClone(value) as AIHistoryRecord[];
}
export const restoreAIHistory = (value: unknown) => parseAIHistory(value).map(entry =>
  entry.status === "queued" || entry.status === "running" ? { ...entry, status: "interrupted" as const } : entry);

export function aiRuntimeProvenance(progress: AIGenerationProgress) {
  const values = progress as unknown as Record<string, unknown>;
  return Object.fromEntries(["backend", "runtimeProfile", "scriptVersion", "protocolVersion", "sessionMode", "runMode", "attemptMode", "attemptIndex", "elapsedMs", "generationDetails", "lmModel", "lmBackend"]
    .filter(key => values[key] !== undefined).map(key => [key, values[key]]));
}
export function historyFromJournal(entry: WorkRecoveryEntry): AIHistoryRecord | null {
  if (entry.kind !== "ai" || !entry.id || !entry.projectId || !entry.trackId || !entry.modelId || !entry.workflowId || !record(entry.params)) return null;
  const artifact = entry.outputFile ? { filePath: entry.outputFile, originalPath: entry.outputFile } : undefined;
  const result: AIHistoryRecord = {
    id: entry.id, projectId: entry.projectId, createdAt: entry.createdAt ?? entry.updatedAt ?? Date.now(), updatedAt: entry.updatedAt ?? Date.now(),
    label: aiCandidateLabel(entry.modelId, entry.workflowId, entry.params.seed), notes: "", favorite: false,
    status: entry.status === "cancelled" ? "cancelled" : artifact ? "completed" : entry.error ? "failed" : "interrupted",
    modelId: entry.modelId, workflowId: entry.workflowId, params: structuredClone(entry.params), trackId: entry.trackId,
    startTime: entry.startTime ?? 0, sourceClipId: entry.sourceClipId, sourceIdentity: entry.sourceIdentity,
    extensionDuration: entry.extensionDuration, requestId: entry.requestId, error: entry.error, artifact, provenance: entry.provenance,
  };
  try { return parseAIHistory([result])[0]; } catch { return null; }
}
export function aiHistoryMatches(entry: AIHistoryRecord, query: string) {
  const haystack = [entry.label, entry.notes, entry.modelId, entry.workflowId, entry.status, entry.params.prompt, entry.params.seed, entry.id].join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => haystack.includes(word));
}

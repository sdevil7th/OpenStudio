import { ACE_STEP_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID, STABLE_AUDIO_3_MODEL_ID } from "../data/aiWorkflows";

export type AIExecutionPreference = "standard" | "disk-offload" | "fp8-storage" | "rocm-fast-startup" | "compile";
const key = "openstudio.ai-execution-preferences.v1";
let cached: Record<string, AIExecutionPreference> | undefined;

function valid(model: string, value: unknown): value is AIExecutionPreference {
  return value === "standard" || model === ACE_STEP_MODEL_ID && (value === "disk-offload" || value === "rocm-fast-startup")
    || model === STABLE_AUDIO_3_MODEL_ID && (value === "fp8-storage" || value === "compile");
}

function read(): Record<string, AIExecutionPreference> {
  if (cached) return cached;
  cached = {};
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    if (value && typeof value === "object") {
      for (const model of [ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID]) {
        const preference = (value as Record<string, unknown>)[model];
        if (valid(model, preference)) cached[model] = preference;
      }
    }
  } catch { /* Standard remains usable if local storage is unavailable. */ }
  return cached;
}

export function getAIExecutionPreference(model: string): AIExecutionPreference {
  return read()[model] ?? "standard";
}

export function setAIExecutionPreference(model: string, value: AIExecutionPreference): void {
  if (!valid(model, value)) throw new Error("This execution option is unavailable for the selected model.");
  cached = { ...read(), [model]: value };
  try { window.localStorage.setItem(key, JSON.stringify(cached)); } catch { /* Keep the session choice. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(key));
}

export function subscribeAIExecutionPreferences(changed: () => void): () => void {
  const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) { cached = undefined; changed(); } };
  window.addEventListener(key, changed);
  window.addEventListener("storage", storage);
  return () => { window.removeEventListener(key, changed); window.removeEventListener("storage", storage); };
}

// Apply only at the native request boundary. These hardware preferences never
// enter portable track/clip parameters, undo history, presets or project files.
const miniKey = "openstudio.minimax.int8.session.v1";
const sessionKey = (model?: string) => model ? `openstudio.${model}.original.session.v1` : miniKey;
type GenerationSession = { preload: boolean; seconds: number };
const sessions = new Map<string, GenerationSession>();

export function getGenerationSession(model?: string): GenerationSession {
  const id = sessionKey(model);
  let session = sessions.get(id);
  if (!session) {
    let value;
    try { value = JSON.parse(window.localStorage.getItem(id) ?? "{}"); } catch { /* use defaults */ }
    session = { preload: value?.preload !== false, seconds: [120, 600, 1800].includes(value?.seconds) ? value.seconds : 120 };
    sessions.set(id, session);
  }
  return session;
}

export function setGenerationSession(value: GenerationSession, model?: string) {
  const id = sessionKey(model);
  sessions.set(id, value);
  try { window.localStorage.setItem(id, JSON.stringify(value)); } catch { /* keep session settings */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(key));
}

export function withAIExecutionPreference(model: string, params: Record<string, unknown>): Record<string, unknown> {
  if (model === MINIMAX_MUSIC_3_MODEL_ID && params.modelVariant === "int8")
    return { ...params, minimaxRetentionSeconds: getGenerationSession().seconds };
  const preference = getAIExecutionPreference(model);
  if (preference === "standard" && params.modelVariant === "original"
      && (model === ACE_STEP_MODEL_ID || model === STABLE_AUDIO_3_MODEL_ID || model === MINIMAX_MUSIC_3_MODEL_ID))
    return { ...params, modelRetentionSeconds: getGenerationSession(model).seconds };
  return preference === "standard" || params.modelVariant === "int8"
    ? { ...params } : { ...params, generationOptimization: preference };
}

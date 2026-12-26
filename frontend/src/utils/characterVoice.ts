import { cloneEngines, engineLanguage, isCloneEngine, type CloneEngine, type OutputLanguageTag } from "./cloneLanguages";
import { isDialogueLanguage } from "./dialogue";
import type { CloneReference } from "./speechSynthesis";

interface CommonBinding {
  version: 1;
  voiceId: string;
  voiceName: string;
  language: string;
  rate: number;
  pitch: number;
}
export interface StockCharacterVoice extends CommonBinding { provider: "windows-local"; delivery?:{emphasis:"none"|"moderate"|"strong";pauseMs:number}; }
export interface CloneCharacterVoice extends CommonBinding {
  provider: CloneEngine;
  modelRevision?: string;
  language: OutputLanguageTag;
  rate: 1;
  pitch: 1;
  referenceHash: string;
  referenceSignature: string;
  /** Journal identity, where JUCE replaces the permission evidence with its digest. */
  requestSignature?: string;
}
export type CharacterVoiceBinding = StockCharacterVoice | CloneCharacterVoice;
const text = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && v.length <= max && !/[\u0000-\u001f]/.test(v);
const number = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

// Project data stores identities/controls only. Never retain provider objects,
// reference paths, private audio, transcripts or permission text in a binding.
export function parseCharacterVoiceBinding(value: unknown): CharacterVoiceBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid character voice binding.");
  const b = value as Record<string, unknown>;
  if (b.version !== 1 || !text(b.voiceId, 2048) || !text(b.voiceName, 200) || !isDialogueLanguage(b.language)
      || !number(b.rate, .75, 1.5) || !number(b.pitch, .8, 1.2)) throw new Error("Invalid character voice controls.");
  const common = { version: 1 as const, voiceId: b.voiceId, voiceName: b.voiceName, language: b.language, rate: b.rate, pitch: b.pitch };
  if (b.provider === "windows-local") {
    const d=b.delivery as StockCharacterVoice["delivery"];
    if(d!==undefined&&(!d||!["none","moderate","strong"].includes(d.emphasis)||!Number.isInteger(d.pauseMs)||d.pauseMs<0||d.pauseMs>2000))throw Error("Unsupported stock delivery controls.");
    return { ...common, provider: b.provider,...(d?{delivery:{emphasis:d.emphasis,pauseMs:d.pauseMs}}:{}) };
  }
  if (isCloneEngine(b.provider) && (b.provider === "qwen3-local" || b.modelRevision === cloneEngines[b.provider].revision) && /^[a-f0-9]{32}$/.test(b.voiceId) && engineLanguage(b.provider,b.language) && b.rate === 1 && b.pitch === 1
      && hash(b.referenceHash) && hash(b.referenceSignature)
      && (b.requestSignature === undefined || hash(b.requestSignature))) {
    return { ...common, provider: b.provider, ...(b.provider === "qwen3-local" ? {} : { modelRevision: cloneEngines[b.provider].revision }), language: b.language as OutputLanguageTag, rate: 1, pitch: 1, referenceHash: b.referenceHash, referenceSignature: b.referenceSignature,
      ...(b.requestSignature === undefined ? {} : { requestSignature: b.requestSignature }) };
  }
  throw new Error("Unsupported character voice provider or cloning controls.");
}

// Pin the complete permission/interval identity without putting its private
// record in a portable project. Key order is explicit and stable across reloads.
export async function cloneReferenceSignature(r: CloneReference): Promise<string> {
  // Preserve legacy signatures; every transcript revision (including clear) retires a saved binding.
  const canonical = JSON.stringify([r.id, r.sha256, r.label, r.rights, r.scope, r.evidence, r.createdAt, r.start, r.duration, r.sampleRate,
    ...(r.transcript ? [[r.transcript.version,r.transcript.revision,r.transcript.language,r.transcript.sha256]] : []),
    ...(r.origin ? [["design",r.origin.version,r.origin.provider,r.origin.modelRevision,r.origin.descriptionHash,r.origin.sampleSha256,r.origin.designId,r.origin.seed,...(r.origin.scriptHash?[r.origin.sampleLanguage,r.origin.scriptHash]:[])]] : [])]);
  return sha256(canonical);
}

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

// Mirrors VoiceCloning.cpp requestReference(). Call only on the vault row.
// Even a proof which literally begins with "sha256:" is private input.
export async function cloneRequestSignature(reference: CloneReference): Promise<string> {
  return cloneReferenceSignature({ ...reference, evidence: "sha256:" + await sha256(reference.evidence) });
}

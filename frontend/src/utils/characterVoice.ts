import { voiceTextDigest } from "../services/voiceTextDigest";
import type { CloneReference } from "./speechSynthesis";

// Keep the editor API together. Project readers import characterVoiceBinding
// directly because the WebKit signature fallback depends on the desktop bridge.
export * from "./characterVoiceBinding";

// Pin the complete permission/interval identity without putting its private
// record in a portable project. Key order is explicit and stable across reloads.
export async function cloneReferenceSignature(r: CloneReference): Promise<string> {
  // Preserve legacy signatures; every transcript revision (including clear) retires a saved binding.
  const canonical = JSON.stringify([r.id, r.sha256, r.label, r.rights, r.scope, r.evidence, r.createdAt, r.start, r.duration, r.sampleRate,
    ...(r.transcript ? [[r.transcript.version,r.transcript.revision,r.transcript.language,r.transcript.sha256]] : []),
    ...(r.origin ? [["design",r.origin.version,r.origin.provider,r.origin.modelRevision,r.origin.descriptionHash,r.origin.sampleSha256,r.origin.designId,r.origin.seed,...(r.origin.scriptHash?[r.origin.sampleLanguage,r.origin.scriptHash]:[])]] : [])]);
  return voiceTextDigest(canonical);
}

// Mirrors VoiceCloning.cpp requestReference(). Call only on the vault row.
// Even a proof which literally begins with "sha256:" is private input.
export async function cloneRequestSignature(reference: CloneReference): Promise<string> {
  return cloneReferenceSignature({ ...reference, evidence: "sha256:" + await voiceTextDigest(reference.evidence) });
}

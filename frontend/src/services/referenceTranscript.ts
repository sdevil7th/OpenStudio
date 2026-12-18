import { productionLibrary, runProductionTask } from "./productionJobs";
import { parseCloneReference, type CloneReference, type ReferenceTranscript } from "../utils/speechSynthesis";
import type { AlignmentLanguage } from "../utils/speechWordTiming";

export interface ProtectedTranscript { reference: CloneReference; transcriptText: string; }
export interface ReferenceTranscriptionStatus { available: boolean; runtimeReady: boolean; ready: boolean; }
export async function referenceTranscriptionStatus(language?: AlignmentLanguage): Promise<ReferenceTranscriptionStatus> {
  const raw=await productionLibrary("speechCloneAsrStatus",language?{language}:{});
  if(typeof raw.available!=="boolean"||typeof raw.runtimeReady!=="boolean"||typeof raw.ready!=="boolean")throw new Error("Invalid transcription setup status.");
  return {available:raw.available,runtimeReady:raw.runtimeReady,ready:raw.ready};
}
export async function setupReferenceTranscription(confirmed:boolean, language?: AlignmentLanguage) {
  if(!confirmed)throw new Error("Confirm the optional transcription model download first.");
  await runProductionTask("speechCloneAsrSetup",{confirmed:true,...(language?{language}:{})});
  return referenceTranscriptionStatus(language);
}
export async function transcribeReference(loaded:ProtectedTranscript):Promise<string> {
  const reference=parseCloneReference(loaded.reference);
  const options={referenceId:reference.id,referenceHash:reference.sha256,transcriptRevision:reference.transcript?.revision??0};
  const task=await runProductionTask("speechCloneTranscribe",options);
  if(typeof task.draftEnvelope!=="string"||!task.draftEnvelope||task.draftEnvelope.length>60000)throw new Error("Invalid protected transcription draft.");
  // Shared job history retains ciphertext only. Words live in this editor promise.
  const reply=await productionLibrary("speechCloneReadDraft",{...options,draftEnvelope:task.draftEnvelope});
  const actual=parseCloneReference(reply.reference);
  if(JSON.stringify(actual)!==JSON.stringify(reference)||reply.model!=="whisper-tiny-en-cpu-v1"||typeof reply.transcriptText!=="string")throw new Error("The reference changed during transcription. Load it again.");
  const words=normalizeReferenceTranscript(reply.transcriptText);
  if(!words)throw new Error("No reference words were recognized. Enter them manually.");
  return words;
}
export function normalizeReferenceTranscript(value:string) {
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new Error("Use plain transcript text without control characters.");
  const words=value.replace(/\r\n?/g,"\n").trim();
  if(words.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(words))throw new Error("Use at most 1000 plain-text transcript characters.");
  return words;
}
async function readReply(raw:Record<string,unknown>,selected:CloneReference):Promise<ProtectedTranscript> {
  const reference=parseCloneReference(raw.reference);
  if(reference.id!==selected.id||reference.sha256!==selected.sha256||typeof raw.transcriptText!=="string")throw new Error("The reference changed while reading its transcript.");
  const words=normalizeReferenceTranscript(raw.transcriptText);
  const hash=words?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(words))),b=>b.toString(16).padStart(2,"0")).join(""):"";
  if(words!==raw.transcriptText||hash!==(reference.transcript?.sha256??""))throw new Error("The protected transcript did not match its fingerprint.");
  return {reference,transcriptText:words};
}
export async function loadReferenceTranscript(reference:CloneReference) {
  const selected=parseCloneReference(reference);
  return readReply(await productionLibrary("speechCloneTranscript",{referenceId:selected.id,referenceHash:selected.sha256}),selected);
}
export async function saveReferenceTranscript(loaded:ProtectedTranscript,words:string,confirmed:boolean,language?:ReferenceTranscript["language"]) {
  if(!confirmed)throw new Error("Review the transcript against this reference interval before saving.");
  const reference=parseCloneReference(loaded.reference),transcriptText=normalizeReferenceTranscript(words);
  const result=await readReply(await productionLibrary("speechCloneSaveTranscript",{referenceId:reference.id,referenceHash:reference.sha256,transcriptRevision:reference.transcript?.revision??0,transcriptText,confirmed:true,...(language?{language}:{})}),reference);
  if(result.transcriptText!==transcriptText || language&&result.reference.transcript?.language!==language)throw new Error("The saved transcript differs from the reviewed text. Reload before generation.");
  return result; // Private vault edit: never retain words in project state/history/Undo.
}

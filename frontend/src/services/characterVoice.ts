import { useDAWStore } from "../store/useDAWStore";
import { getProjectActivation } from "../utils/projectLifetime";
import { cloneEngines, engineLanguageTag, needsReferenceWords, type CloneEngine, type OutputLanguageTag } from "../utils/cloneLanguages";
import { bindingFor, languageOf } from "../utils/dialogueVariants";
import { languageMatches } from "../utils/speechControls";
import { cloneReferenceSignature, cloneRequestSignature, parseCharacterVoiceBinding, type CharacterVoiceBinding, type CloneCharacterVoice, type StockCharacterVoice } from "../utils/characterVoice";
import type { CloneReference, SpeechVoice } from "../utils/speechSynthesis";
import { editProductionDocument } from "./productionWorkflows";
import { cloningReferences, cloningStatus, generateClonedSpeech, generateSpeech, installedSpeechVoices } from "./speechSynthesis";

const state = () => useDAWStore.getState();
function capture(cueId: string, requireCharacter = false) {
  const document = state().productionDocument, activation = getProjectActivation();
  const cue = document.cues.find(c => c.id === cueId);
  const character = document.characters?.find(c => c.id === cue?.dialogue?.characterId);
  if (!cue || cue.kind !== "speech" || !cue.dialogue || (!character && (requireCharacter || cue.dialogue.characterId)))
    throw new Error("Save a speech cue assigned to a character first.");
  if (state().cueDrafts.has(cueId)) throw new Error("Save the dialogue line before changing or using its voice.");
  return { document, activation, cue, character };
}
type Context = ReturnType<typeof capture>;
function current(c: Context) {
  if (getProjectActivation() !== c.activation || state().productionDocument !== c.document || state().cueDrafts.has(c.cue.id))
    throw new Error("The project, cue or character changed while checking its voice. Try again.");
}
function compatible(c: Context, language: string) {
  if (!languageMatches(c.cue.dialogue?.language === "und" ? c.character?.language : c.cue.dialogue?.language, language))
    throw new Error("The voice does not match the character and cue language labels. Edit them explicitly or choose a matching voice.");
}
function setLineBinding(c: Context, voiceOverride?: CharacterVoiceBinding) {
  if (!voiceOverride && !c.cue.voiceOverride) return;
  const cues = c.document.cues.map(cue => cue === c.cue ? { ...cue, voiceOverride } : cue);
  editProductionDocument({ ...c.document, cues }, voiceOverride ? "Cast voice for this line" : "Clear line voice override");
}
function save(c: Context, binding: CharacterVoiceBinding, lineOnly: boolean) {
  current(c);
  compatible(c, binding.language);
  if (lineOnly) return setLineBinding(c, binding);
  const { character } = c;
  if (!character) throw new Error("Assign a character before saving a shared voice.");
  const language = languageOf(c.cue);
  const characters = c.document.characters!.map(ch => {
    if (ch.id !== character.id) return ch;
    if (language === "und" || language === ch.language.toLowerCase() || (!ch.voiceBinding && languageMatches(ch.language, binding.language)))
      return { ...ch, voiceBinding: binding };
    return { ...ch, voicesByLanguage: { ...ch.voicesByLanguage, [language]: binding } };
  });
  editProductionDocument({ ...c.document, characters }, "Save character voice and controls");
}

export async function saveStockCharacterVoice(cueId: string, selection: { voiceId: string; language: string; rate: number; pitch: number; delivery?: StockCharacterVoice["delivery"] },lineOnly=false) {
  const c = capture(cueId, !lineOnly), catalog = await installedSpeechVoices(); current(c);
  const voice = catalog.voices.find(v => v.id === selection.voiceId && v.language === selection.language);
  if (!voice) throw new Error("The selected stock voice is unavailable or its language changed. Refresh and choose it explicitly.");
  save(c, parseCharacterVoiceBinding({ version: 1, provider: "windows-local", ...selection, voiceName: voice.name }),lineOnly);
}
export async function saveCloneCharacterVoice(cueId: string, selection: CloneReference, language: OutputLanguageTag = "en",lineOnly=false,provider:CloneEngine="qwen3-local") {
  const c = capture(cueId, !lineOnly), catalog = await cloningReferences(); current(c);
  const reference = catalog.references.find(r => r.id === selection.id);
  const referenceSignature = reference && await cloneReferenceSignature(reference);
  if (!reference || referenceSignature !== await cloneReferenceSignature(selection)) throw new Error("The protected reference changed or is unavailable. Refresh and review its permission record.");
  const requestSignature = await cloneRequestSignature(reference); current(c);
  if(needsReferenceWords(provider,reference))throw Error("Save a reviewed reference transcript to cast an IndicF5 voice.");
  save(c, parseCharacterVoiceBinding({ version: 1, provider, ...(provider==="qwen3-local"?{}:{modelRevision:cloneEngines[provider].revision}), voiceId: reference.id, voiceName: reference.label, language, rate: 1, pitch: 1, referenceHash: reference.sha256, referenceSignature, requestSignature }),lineOnly);
}
// A line reset must remain harmless after Undo or a repeated click.
export function clearLineVoiceOverride(cueId: string) {
  setLineBinding(capture(cueId));
}
export function clearCharacterVoice(cueId: string) {
  const c = capture(cueId);
  if (c.cue.voiceOverride) return setLineBinding(c);
  const { character } = c;
  if (!character || !bindingFor(c.cue, character)) return;
  editProductionDocument({ ...c.document, characters: c.document.characters!.map(ch => {
    if (ch.id !== character.id) return ch;
    if(ch.voicesByLanguage?.[languageOf(c.cue)]){const languages={...ch.voicesByLanguage};delete languages[languageOf(c.cue)];return {...ch,voicesByLanguage:languages};}
    const { voiceBinding, ...rest } = ch; void voiceBinding; return rest;
  }) }, "Clear character voice binding");
}

export type ResolvedCharacterVoice =
  | { provider: "windows-local"; binding: StockCharacterVoice; voices: SpeechVoice[]; ready: true; reason: string }
  | { provider: CloneEngine; binding: CloneCharacterVoice; reference: CloneReference; ready: boolean; reason: string };

async function resolve(c: Context): Promise<ResolvedCharacterVoice> {
  const saved = bindingFor(c.cue, c.character);
  if (!saved) throw new Error("Save a voice for this line or its assigned character first.");
  const binding = parseCharacterVoiceBinding(saved);
  compatible(c, binding.language);
  if (binding.provider === "windows-local") {
    const catalog = await installedSpeechVoices(); current(c);
    const voice = catalog.voices.find(v => v.id === binding.voiceId && v.language === binding.language);
    if (!voice) throw new Error("The saved character voice is unavailable here. Select and save a replacement explicitly; no voice was substituted.");
    return { provider: binding.provider, binding, voices: catalog.voices, ready: true, reason: `Available: ${voice.name} · ${voice.language}` };
  }
  const [status, catalog] = await Promise.all([cloningStatus(binding.provider), cloningReferences()]); current(c);
  const reference = catalog.references.find(r => r.id === binding.voiceId);
  if (!reference || reference.sha256 !== binding.referenceHash || await cloneReferenceSignature(reference) !== binding.referenceSignature
      || (binding.requestSignature && await cloneRequestSignature(reference) !== binding.requestSignature))
    throw new Error("The saved protected reference is missing, changed or belongs to another user. Review and save a permitted replacement explicitly.");
  current(c);
  if(needsReferenceWords(binding.provider,reference))throw Error("Save a reviewed reference transcript to generate with IndicF5.");
  return { provider: binding.provider, binding, reference, ready: status.available && status.ready, reason: status.ready ? "Protected reference verified; local cloning runtime ready." : status.reason || "Set up the existing cloning runtime explicitly before generation." };
}
export async function checkCharacterVoice(cueId: string) { return resolve(capture(cueId)); }
export async function generateCharacterSpeech(cueId: string) {
  const c = capture(cueId), resolved = await resolve(c); current(c);
  if (!resolved.ready) throw new Error(resolved.reason);
  const b = resolved.binding;
  const result = resolved.provider === "windows-local"
    ? await generateSpeech(cueId, b.voiceId, b.rate, b.pitch, b.language,...(resolved.provider === "windows-local" && resolved.binding.delivery ? [resolved.binding.delivery] : []))
    : await generateClonedSpeech(cueId, resolved.reference, resolved.binding.language, resolved.provider);
  if (getProjectActivation() !== c.activation) throw new Error("Speech remains in the original project's history. Reopen it to review the result.");
  // Older projects pin the vault identity only. Resolve the redacted identity
  // from that verified record without rewriting the project or relaxing checks.
  const matchesVoice = resolved.provider === "windows-local"
    ? result.language === b.language
    : engineLanguageTag(resolved.provider, result.language) === b.language && result.clone
      && await cloneReferenceSignature(result.clone) === (resolved.binding.requestSignature ?? await cloneRequestSignature(resolved.reference));
  if (result.provider !== b.provider || result.voiceId !== b.voiceId || Math.abs(result.rate-b.rate) > 1e-9 || Math.abs((result.pitch ?? 1)-b.pitch) > 1e-9 || !matchesVoice)
    throw new Error("The generated result does not match the captured character voice. Inspect its history before using it.");
  if (getProjectActivation() !== c.activation) throw new Error("The project changed while checking the completed character speech. Inspect the original history.");
  const live = state().productionDocument;
  const cue = live.cues.find(line => line.id === cueId);
  const character = live.characters?.find(entry => entry.id === cue?.dialogue?.characterId);
  if (state().cueDrafts.has(cueId) || JSON.stringify(bindingFor(cue, character)) !== JSON.stringify(bindingFor(c.cue, c.character)))
    throw new Error("The line or its saved voice changed. Review the completed take in speech history.");
  return result; // Bindings are defaults for new requests, never replacements for accepted audio.
}

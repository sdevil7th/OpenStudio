import type { LyricCue } from "./productionDocument";
import { isDialogueLanguage, type DialogueCharacter } from "./dialogue";
import { languageMatches } from "./speechControls";
import { parseCharacterVoiceBinding, type CharacterVoiceBinding } from "./characterVoiceBinding";

export interface SourceRevision {
  id: string;
  text: string;
  start: number;
  end: number;
  characterId: string;
  language: string;
}
export interface TranslationLink {
  source: SourceRevision;
  selected: boolean;
  model?: { id: string; revision: string };
}
export const languageOf = (cue: LyricCue) => cue.dialogue?.language.toLowerCase() ?? "und";
export function sourceRevision(cue: LyricCue): SourceRevision {
  return { id: cue.id, text: cue.text, start: cue.start, end: cue.end,
    characterId: cue.dialogue?.characterId ?? "", language: languageOf(cue) };
}
export function revisionMatches(cue: LyricCue | undefined, link: TranslationLink) {
  if (!cue || cue.translation || cue.kind !== "speech") return false;
  const current = sourceRevision(cue);
  return (Object.keys(current) as (keyof SourceRevision)[]).every(key => current[key] === link.source[key]);
}
export function parseTranslation(value: unknown): TranslationLink {
  const link = value as TranslationLink;
  const s = link?.source;
  const bounded = (v: unknown, max: number) => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
  if (!s || !bounded(s.id,128) || !s.id.trim() || !bounded(s.text,8000) || !s.text.trim() ||
      !bounded(s.characterId,128) || !isDialogueLanguage(s.language) || !Number.isFinite(s.start) ||
      !Number.isFinite(s.end) || s.start < 0 || s.end <= s.start || s.end > 86400 || typeof link.selected !== "boolean")
    throw Error("Invalid reviewed translation source.");
  const m = link.model;
  if (m !== undefined && (!m || !bounded(m.id,200) || !m.id.trim() || !/^[a-f0-9]{40}$/.test(m.revision))) throw Error("Invalid translation model revision.");
  return { source: {id:s.id,text:s.text,start:s.start,end:s.end,characterId:s.characterId,language:s.language.toLowerCase()},
    selected:link.selected,...(m ? {model:{id:m.id,revision:m.revision}} : {}) };
}
export function validateTranslationLinks(cues: LyricCue[]) {
  const roots = new Map(cues.map(c => [c.id,c]));
  const selected = new Set<string>();
  for (const c of cues) {
    if (!c.translation) continue;
    const root = roots.get(c.translation.source.id);
    if (c.kind !== "speech" || !c.dialogue || !root || root.kind !== "speech" || root.translation || root.id === c.id)
      throw Error("Unlink dependent translations before deleting or changing their source line.");
    const key = JSON.stringify([root.id,languageOf(c)]);
    if (c.translation.selected && selected.has(key)) throw Error("Choose one translation per source line and language.");
    if (c.translation.selected) selected.add(key);
  }
}
export function captionChoices(cues: LyricCue[]) {
  const languages = [...new Set(cues.filter(c=>c.kind==="speech").map(languageOf))].sort();
  return [...languages.map(value=>({value,label:value==="und"?"Dialogue (unspecified language)":"Dialogue ("+value+")"})),
    ...(cues.some(c=>c.kind==="lyric")?[{value:"@lyrics",label:"Lyrics"}]:[])];
}
export function captionCues(cues: LyricCue[], scope: string) {
  const roots = new Map(cues.map(c=>[c.id,c]));
  return cues.filter(c => {
    if (scope === "@lyrics") return c.kind === "lyric";
    if (c.kind !== "speech" || languageOf(c) !== scope || c.translation && !c.translation.selected) return false;
    if (c.translation && !revisionMatches(roots.get(c.translation.source.id),c.translation))
      throw Error("Review the translation after the source edit: "+c.text);
    return true;
  }).sort((a,b)=>a.start-b.start || a.end-b.end || (a.id<b.id?-1:a.id>b.id?1:0));
}
/** Validate a translation if either its own timing or its source touches the
 * delivery. A reviewed translation can legitimately have its own timing. */
export function captionRange(cues: LyricCue[], scope: string, start: number, end: number, partial = false) {
  const intersects = (cue: LyricCue) => cue.start < end && cue.end > start;
  const sources = new Map(cues.filter(c => !c.translation).map(c => [c.id, c]));
  const translated = new Set<string>();
  const stale: LyricCue[] = [];
  const relevant = cues.filter(c => {
    const link = c.translation;
    if (!link) return true;
    if (!link.selected || languageOf(c) !== scope) return false;
    const source = sources.get(link.source.id);
    if (!intersects(c) && !(source && intersects(source))) return false;
    translated.add(link.source.id);
    if (partial && !revisionMatches(source, link)) {
      stale.push(c);
      return false;
    }
    return true;
  });
  return {lines: captionCues(relevant, scope).filter(intersects), translated, stale};
}
export function bindingFor(cue?: LyricCue | null, character?: DialogueCharacter): CharacterVoiceBinding | undefined {
  if (!cue || cue.kind !== "speech" || !cue.dialogue) return;
  if (cue.voiceOverride) return cue.voiceOverride;
  if (!character) return;
  const assigned = character.voicesByLanguage?.[languageOf(cue)];
  if (assigned) return assigned;
  if (character.voiceBinding && languageMatches(cue.dialogue?.language,character.voiceBinding.language)) return character.voiceBinding;
}
export function parseLocaleBindings(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length>128) throw Error("Invalid character languages.");
  const result: Record<string,CharacterVoiceBinding> = {};
  for (const [locale,value] of Object.entries(raw)) {
    const key=locale.toLowerCase(), binding=parseCharacterVoiceBinding(value);
    if (!isDialogueLanguage(key) || !languageMatches(key,binding.language) || Object.prototype.hasOwnProperty.call(result,key)) throw Error("Invalid cast language.");
    result[key]=binding;
  }
  return result;
}

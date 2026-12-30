import { cloneLanguage, type CloneLanguageTag } from "./cloneLanguages";
import { parseTranslation, parseLocaleBindings, validateTranslationLinks, type TranslationLink } from "./dialogueVariants";
import { parseCharacterVoiceBinding, type CharacterVoiceBinding } from "./characterVoiceBinding";
import {parseSpeechPreparation,type SpeechPreparation} from "./speechPreparation";
import {parseSpeechProvenance,parseDesignedVoiceOrigin,type DesignedVoiceOrigin,type SpeechProvenance} from "./speechSynthesis";
import { parseDialogue, isDialogueLanguage, type DialogueCharacter, type DialogueCue } from "./dialogue";
import { parseDialogueMicSource, type DialogueMicSource } from "./dialogueMicSource";
export interface LyricCue { id: string; start: number; end: number; text: string; voiceId: string; kind: "lyric" | "speech"; dialogue?: DialogueCue; translation?: TranslationLink; voiceOverride?: CharacterVoiceBinding; }
export interface DesignedCuePerformance {origin:DesignedVoiceOrigin; cueId:string; text:string; start:number; end:number; duration:number; language:CloneLanguageTag;}
export interface VocalSource { id: string; name: string; filePath: string; rights: "self" | "permission" | "licensed" | "synthetic"; evidence: string; speech?:SpeechProvenance; design?:DesignedCuePerformance; channelSource?:DialogueMicSource; }
export interface ReviewNote { id: string; author: string; text: string; time: number; status: "open" | "resolved"; baseVersionId: string; }
export interface VideoReference { filePath: string; offset: number; width: number; height: number; durationSeconds: number; fps: number; }
export interface NarrationParagraph {id:string;text:string;locked:boolean;requestId?:string;takeIds?:string[];review?:{requestId:string;at:number};}
export interface ProductionDocument { narration?: NarrationParagraph[]; version: 1 | 2; cues: LyricCue[]; voices: VocalSource[]; reviews: ReviewNote[]; video: VideoReference | null; characters?: DialogueCharacter[]; speechPreparation?:SpeechPreparation; }
export const emptyProductionDocument = (): ProductionDocument => ({ version: 1, cues: [], voices: [], reviews: [], video: null });
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number, empty = false): v is string => typeof v === "string" && (empty || !!v.trim()) && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const number = (v: unknown, min = 0, max = 86400): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
export function parseProductionDocument(value?: unknown): ProductionDocument {
  if (value === undefined) return emptyProductionDocument();
  if (!obj(value) || value.version !== 1 && value.version !== 2) throw new Error("Unsupported production document.");
  const array = (key: string, max: number) => { const v = value[key]; if (!Array.isArray(v) || v.length > max) throw new Error("Invalid " + key); return v; };
  const ids = new Set<string>();
  const id = (v: unknown) => { if (!text(v, 128) || ids.has(v) || ["__proto__", "constructor", "prototype"].includes(v)) throw new Error("Invalid/duplicate production identity."); ids.add(v); return v; };
  const voices = array("voices", 2048).map((v): VocalSource => {
    if (!obj(v) || !text(v.name, 200) || !text(v.filePath, 32768) || !["self", "permission", "licensed","synthetic"].includes(String(v.rights)) || !text(v.evidence, 4000)||v.rights==="synthetic"&&v.speech===undefined&&v.design===undefined&&v.channelSource===undefined) throw new Error("A vocal source needs ownership/permission and provenance notes.");
    const channelSource = v.channelSource === undefined ? undefined : parseDialogueMicSource(v.channelSource);
    if (channelSource && (v.speech !== undefined || v.design !== undefined)) throw new Error("A microphone take must retain its original source identity.");
    let design:DesignedCuePerformance|undefined;
    if(v.design!==undefined) {
      const d=v.design;
      if(v.rights!=="synthetic"||v.speech!==undefined||!obj(d)||!text(d.cueId,128)||!text(d.text,160)
        ||!number(d.start)||!number(d.end)||d.end<=d.start||!number(d.duration,1/24000,20)||d.duration>=20||!cloneLanguage(d.language))
        throw Error("Invalid original-voice cue performance.");
      const origin=parseDesignedVoiceOrigin(d.origin), language=cloneLanguage(d.language)!;
      if ((origin.sampleLanguage ?? "English") !== language.name) throw Error("Original voice language does not match the retained sample.");
      design={origin,cueId:d.cueId,text:d.text,start:d.start,end:d.end,duration:d.duration,language:language.tag};
    }
    return { id: id(v.id), name: v.name, filePath: v.filePath, ...(design?{design}:{}), rights: v.rights as VocalSource["rights"], evidence: v.evidence,...(v.speech===undefined?{}:{speech:parseSpeechProvenance(v.speech)}),...(channelSource?{channelSource}:{}) };
  });
  const voicesById = new Map(voices.map(voice => [voice.id, voice]));
  for (const voice of voices) {
    const mic = voice.channelSource;
    if (!mic) continue;
    const original = voicesById.get(mic.originalVoiceId);
    const originalHash = original?.speech?.sha256 ?? original?.design?.origin.sampleSha256;
    if (!original || original.channelSource || original.filePath === voice.filePath || original.rights !== voice.rights
        || (originalHash && originalHash !== mic.sourceSha256))
      throw new Error("The microphone take does not match its retained stereo source.");
  }
  const characters = value.characters===undefined ? undefined : array("characters",128).map((c):DialogueCharacter=>{
    if(!obj(c)||!text(c.name,200)||!isDialogueLanguage(c.language))throw new Error("A dialogue character needs a name and language tag (or und).");
    return {id:id(c.id),name:c.name,language:c.language,...(c.voicesByLanguage===undefined?{}:{voicesByLanguage:parseLocaleBindings(c.voicesByLanguage)}),...(c.voiceBinding===undefined?{}:{voiceBinding:parseCharacterVoiceBinding(c.voiceBinding)})};
  });
  const cues = array("cues", 2048).map((c): LyricCue => {
    if (!obj(c) || !number(c.start) || !number(c.end) || c.end <= c.start || !text(c.text, 8000) || !text(c.voiceId, 128, true) || c.voiceId && !voices.some(v => v.id === c.voiceId) || !["lyric", "speech"].includes(String(c.kind))) throw new Error("Invalid timed lyric/speech cue.");
    const cue:LyricCue = { id: id(c.id), start: c.start, end: c.end, text: c.text, voiceId: c.voiceId, kind: c.kind as LyricCue["kind"] };
    if(c.dialogue!==undefined)cue.dialogue=parseDialogue(c.dialogue,cue,voices,characters??[],id);
    if(c.translation!==undefined) cue.translation=parseTranslation(c.translation);
    if(c.voiceOverride!==undefined) cue.voiceOverride=parseCharacterVoiceBinding(c.voiceOverride);
    return cue;
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  const narration=value.narration===undefined?undefined:array("narration",512).map((p):NarrationParagraph=>{
    if(!obj(p)||!text(p.text,1000)||typeof p.locked!=="boolean"||p.requestId!==undefined&&!text(p.requestId,128))throw Error("Invalid narration paragraph.");
    if(p.takeIds!==undefined && (!Array.isArray(p.takeIds)||p.takeIds.length>32||p.takeIds.some(v=>!text(v,128))||new Set(p.takeIds).size!==p.takeIds.length||p.requestId && !p.takeIds.includes(p.requestId)))throw Error("Invalid narration takes.");
    const marker=p.review;
    if(marker!==undefined && (!obj(marker)||!text(marker.requestId,128)||typeof marker.at!=="number"||!Number.isFinite(marker.at)||marker.at<0||marker.at>60||
      !(Array.isArray(p.takeIds)?p.takeIds.includes(marker.requestId):p.requestId===marker.requestId)))throw Error("Invalid narration review point.");
    return {id:id(p.id),text:p.text,locked:p.locked,...(marker?{review:{requestId:marker.requestId as string,at:marker.at as number}}:{}),...(Array.isArray(p.takeIds)?{takeIds:[...p.takeIds] as string[]}:{}),...(p.requestId?{requestId:p.requestId as string}:{})};
  });
  validateTranslationLinks(cues);
  const reviews = array("reviews", 1024).map((r): ReviewNote => {
    if (!obj(r) || !text(r.author, 200) || !text(r.text, 8000) || !number(r.time) || !["open", "resolved"].includes(String(r.status)) || !text(r.baseVersionId, 128, true)) throw new Error("Invalid review comment.");
    return { id: id(r.id), author: r.author, text: r.text, time: r.time, status: r.status as ReviewNote["status"], baseVersionId: r.baseVersionId };
  });
  let video: VideoReference | null = null;
  if (value.video !== null) {
    const v = value.video;
    if (!obj(v) || !text(v.filePath, 32768) || !number(v.offset, -86400) || !number(v.width, 1, 16384) || !number(v.height, 1, 16384) || !number(v.durationSeconds, .001) || !number(v.fps, 1, 240)) throw new Error("Invalid video reference.");
    video = { filePath: v.filePath, offset: v.offset, width: v.width, height: v.height, durationSeconds: v.durationSeconds, fps: v.fps };
  }
  return { ...(narration?{narration}:{}),version: value.version===2 || !!narration || cues.some(c=>c.translation||c.voiceOverride) || characters?.some(c=>c.voicesByLanguage) ? 2 : 1, voices, cues, reviews, video, ...(characters===undefined?{}:{characters}),...(value.speechPreparation===undefined?{}:{speechPreparation:parseSpeechPreparation(value.speechPreparation)}) };
}
function stamp(seconds: number, separator: string) {
  const ms = Math.round(seconds * 1000), sec = Math.floor(ms / 1000);
  return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(n => String(n).padStart(2, "0")).join(":") + separator + String(ms % 1000).padStart(3, "0");
}
export function exportSubtitles(cues: LyricCue[]): string {
  return cues.map((c, i) => String(i + 1) + "\n" + stamp(c.start, ",") + " --> " + stamp(c.end, ",") + "\n" + c.text.replace(/\r/g, "")).join("\n\n") + "\n";
}
export function parseTimedLyrics(input: string, format: "srt" | "lrc"): LyricCue[] {
  if (input.length > 1024 * 1024) throw new Error("Timed text exceeds 1 MiB.");
  const cues: LyricCue[] = [], add = (start: number, end: number, value: string) => {
    const text = value.trim(); if (!text || !number(start) || !number(end) || end <= start) throw new Error("Invalid cue interval or text.");
    cues.push({ id: crypto.randomUUID(), start, end, text, voiceId: "", kind: "lyric" });
  };
  if (format === "srt") {
    const time = (s: string) => { const m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(s); if (!m || +m[2] > 59 || +m[3] > 59) throw new Error("Invalid subtitle timestamp."); return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000; };
    for (const block of input.replace(/^\uFEFF/, "").replace(/\r/g, "").trim().split(/\n\s*\n/)) {
      const lines = block.split("\n"); if (/^\d+$/.test(lines[0])) lines.shift();
      const match = /^(\S+)\s+-->\s+(\S+)$/.exec(lines.shift() || ""); if (!match) throw new Error("Unsupported SRT block; positioning/markup must be simplified first.");
      add(time(match[1]), time(match[2]), lines.join("\n"));
    }
  } else {
    const lines: Array<{ start: number; text: string }> = [];
    for (const line of input.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim())) {
      if (/^\[(ar|al|ti|by):.*\]$/.test(line)) continue;
      const tags = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g)], value = line.replace(/\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/g, "").trim();
      if (!tags.length || tags.some(t => +t[2] > 59) || !value) throw new Error("Unsupported LRC line; use explicit timestamps without offset directives.");
      for (const t of tags) lines.push({ start: +t[1] * 60 + +t[2] + Number("0." + (t[3] || "0")), text: value });
    }
    lines.sort((a, b) => a.start - b.start); lines.forEach((l, i) => add(l.start, lines[i + 1]?.start ?? l.start + 4, l.text));
  }
  if (!cues.length || cues.length > 2048) throw new Error("Choose 1–2048 timed cues.");
  return cues;
}
export interface ReviewFile { format: "openstudio-review"; version: 1; projectId: string; baseVersionId: string; notes: ReviewNote[]; }
export function parseReviewFile(value: unknown): ReviewFile {
  if (!obj(value) || value.format !== "openstudio-review" || value.version !== 1 || !text(value.projectId, 128) || !text(value.baseVersionId, 128, true)) throw new Error("Invalid review file.");
  return { format: "openstudio-review", version: 1, projectId: value.projectId, baseVersionId: value.baseVersionId, notes: parseProductionDocument({ ...emptyProductionDocument(), reviews: value.notes }).reviews };
}
export function mergeReviewNotes(local: ReviewNote[], incoming: ReviewNote[], strategy: "local" | "incoming") {
  const merged = new Map(local.map(r => [r.id, r])), conflicts: string[] = [];
  for (const r of incoming) { const previous = merged.get(r.id); if (previous && JSON.stringify(previous) !== JSON.stringify(r)) { conflicts.push(r.id); if (strategy === "local") continue; } merged.set(r.id, r); }
  if (merged.size > 1024) throw new Error("Merged review exceeds 1024 notes.");
  return { notes: [...merged.values()], conflicts };
}
export function compareDocuments(current: Record<string, unknown>, saved: Record<string, unknown>) {
  const changes: string[] = [], skip = new Set(["savedAt", "undoHistory", "mediaPathMode", "mediaOrigins", "mediaRelinks"]);
  for (const key of new Set([...Object.keys(current), ...Object.keys(saved)])) if (!skip.has(key) && JSON.stringify(current[key]) !== JSON.stringify(saved[key])) changes.push(key);
  return changes.sort();
}
export function deliveryRecommendation(result: { integrated: number | null; truePeak: number | null }, target: number, ceiling: number) {
  if (!number(target, -36, -9) || !number(ceiling, -9, 0) || result.integrated === null || result.truePeak === null || !Number.isFinite(result.integrated) || !Number.isFinite(result.truePeak)) return null;
  const desiredGain = target - result.integrated, safeGain = Math.min(desiredGain, ceiling - result.truePeak);
  return { desiredGain, safeGain, needsDynamics: desiredGain > safeGain + .01, predictedIntegrated: result.integrated + safeGain, predictedTruePeak: result.truePeak + safeGain };
}

export function describeVersionChanges(current: Record<string, unknown>, saved: Record<string, unknown>): string[] {
  const tracks = (v: unknown): Array<Record<string, unknown>> => Array.isArray(v) ? v.filter((t): t is Record<string, unknown> => !!t && typeof t === "object") : [];
  const before = new Map(tracks(saved.tracks).map(t => [String(t.id), t])), after = new Map(tracks(current.tracks).map(t => [String(t.id), t]));
  const details: string[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id), name = String(b?.name || a?.name || id);
    if (!a || !b) details.push(name + (b ? ": added since version" : ": removed since version"));
    else {
      const fields = compareDocuments(b, a).filter(k => !["clips", "midiClips"].includes(k));
      if (fields.length) details.push(name + ": track fields changed — " + fields.join(", "));
      for (const kind of ["clips", "midiClips"]) {
        const oldClips = new Map(tracks(a[kind]).map(c => [String(c.id), c])), newClips = new Map(tracks(b[kind]).map(c => [String(c.id), c]));
        let added = 0, removed = 0, changed = 0;
        for (const id of new Set([...oldClips.keys(), ...newClips.keys()])) if (!oldClips.has(id)) added++; else if (!newClips.has(id)) removed++; else if (compareDocuments(newClips.get(id)!, oldClips.get(id)!).length) changed++;
        if (added || removed || changed) details.push(name + " " + (kind === "clips" ? "audio" : "MIDI") + ": " + added + " added, " + removed + " removed, " + changed + " changed");
      }
    }
    if (details.length >= 256) { details.push("Further track details omitted; complete document fields are still compared."); break; }
  }
  return details;
}

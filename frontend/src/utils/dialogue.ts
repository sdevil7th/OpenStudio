import type { CharacterVoiceBinding } from "./characterVoiceBinding";
import { parseManualWordTiming, parseReviewedStarts, parseWordAlignment, type DialogueWordAlignment, type ManualWordTiming } from "./speechWordTiming";
import type { LyricCue, VocalSource } from "./productionDocument";

export interface DialogueCharacter { id: string; name: string; language: string; voiceBinding?: CharacterVoiceBinding; voicesByLanguage?: Record<string,CharacterVoiceBinding>; }
export interface DialogueTake { id: string; voiceId: string; label: string; offset: number; duration: number; reviewedWordStarts?: number[]; alignment?: DialogueWordAlignment; manualWordTiming?: ManualWordTiming; }
export interface DialogueAcceptance { takeId: string; text: string; start: number; end: number; characterId: string; language: string; }
export interface DialogueCue {
  characterId: string; language: string; status: "draft" | "ready" | "recorded" | "needs-review" | "approved";
  notes: string; direction?: string; takes: DialogueTake[]; accepted: DialogueAcceptance | null;
}
export const emptyDialogue = (): DialogueCue => ({ characterId:"",language:"und",status:"draft",notes:"",takes:[],accepted:null });
export const isDialogueLanguage = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(v);
const obj = (v: unknown): v is Record<string,unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v:unknown,max:number): v is string => typeof v === "string" && v.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const seconds = (v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=86400;
export const maxLineDirection = 450;
export function parseLineDirection(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value !== "string" || !text(value.trim(), maxLineDirection))
    throw new Error(`Enter up to ${maxLineDirection} characters of plain text for the line direction.`);
  return value.trim() || undefined;
}
export function acceptanceMatches(cue: Pick<LyricCue,"text"|"start"|"end"|"voiceId">, d: DialogueCue): boolean {
  const a=d.accepted,t=d.takes.find(t=>t.id===a?.takeId);
  return !!a && !!t && cue.voiceId===t.voiceId && a.text===cue.text && a.start===cue.start && a.end===cue.end && a.characterId===d.characterId && a.language===d.language;
}
export function parseDialogue(raw: unknown, cue: Pick<LyricCue,"text"|"start"|"end"|"voiceId"|"kind">, voices: VocalSource[], characters: DialogueCharacter[], id:(v:unknown)=>string): DialogueCue {
  if(!obj(raw)||cue.kind!=="speech"||!text(raw.characterId,128)||raw.characterId&&!characters.some(c=>c.id===raw.characterId)||!isDialogueLanguage(raw.language)
    ||!text(raw.notes,4000)||!["draft","ready","recorded","needs-review","approved"].includes(String(raw.status))||!Array.isArray(raw.takes)||raw.takes.length>32)throw new Error("Invalid dialogue cue metadata.");
  const takes=raw.takes.map((t):DialogueTake=>{
    if(!obj(t)||!text(t.voiceId,128)||!voices.some(v=>v.id===t.voiceId)||!text(t.label,200)||!t.label.trim()||!seconds(t.offset)||!seconds(t.duration)||t.duration<=0||t.offset+t.duration>86400)throw new Error("Invalid dialogue take or missing retained vocal source.");
    const voice=voices.find(v=>v.id===t.voiceId),source=voice?.speech;
    const alignment=t.alignment===undefined?undefined:parseWordAlignment(t.alignment,{offset:t.offset,duration:t.duration},source?.sha256??voice?.design?.origin.sampleSha256??voice?.channelSource?.monoSha256);
    if (alignment && source && alignment.sourceSampleRate!==source.sampleRate) throw new Error("The alignment uses another recording sample rate.");
    const measured=t.offset===0&&source?.duration===t.duration?source.wordOnsets:undefined;
    if (alignment && measured) throw new Error("A take with measured voice timings cannot also claim estimated timings.");
    const manual = t.manualWordTiming === undefined ? undefined : parseManualWordTiming(t.manualWordTiming,
      {offset: t.offset, duration: t.duration}, source?.sha256 ?? voice?.design?.origin.sampleSha256 ?? voice?.channelSource?.monoSha256);
    if (manual && (measured || alignment || t.reviewedWordStarts !== undefined)) throw new Error("Conflicting timing sources for this take.");
    const reviewed=t.reviewedWordStarts===undefined?undefined:parseReviewedStarts(t.reviewedWordStarts,measured??alignment?.words,t.duration);
    return {id:id(t.id),voiceId:t.voiceId,label:t.label,offset:t.offset,duration:t.duration,...(reviewed?{reviewedWordStarts:reviewed}:{}),...(alignment?{alignment}:{}),...(manual?{manualWordTiming:manual}:{})};
  });
  let accepted:DialogueAcceptance|null=null;
  if(raw.accepted!==null){const a=raw.accepted;if(!obj(a)||!text(a.takeId,128)||!takes.some(t=>t.id===a.takeId)||!text(a.text,8000)||!seconds(a.start)||!seconds(a.end)||a.end<=a.start||!text(a.characterId,128)||!isDialogueLanguage(a.language))throw new Error("Invalid accepted dialogue take.");accepted={takeId:a.takeId,text:a.text,start:a.start,end:a.end,characterId:a.characterId,language:a.language};}
  const result:DialogueCue={characterId:raw.characterId,language:raw.language,status:raw.status as DialogueCue["status"],notes:raw.notes,takes,accepted};
  const direction = parseLineDirection(raw.direction);
  if (direction) result.direction = direction;
  if(result.status==="approved"&&!accepted)throw new Error("Approve a retained take before marking dialogue approved.");
  // Editing the script/timing never deletes an accepted take or silently approves new text.
  if(result.status==="approved"&&!acceptanceMatches(cue,result))result.status="needs-review";
  return result;
}
export function dialogueRehearsalRange(cue:Pick<LyricCue,"start"|"end">,pre:number,post:number){
  if(!seconds(cue.start)||!seconds(cue.end)||cue.end<=cue.start||![pre,post].every(n=>Number.isFinite(n)&&n>=0&&n<=10)||cue.end-cue.start>600)throw new Error("Rehearse a cue up to 10 minutes, with 0–10 seconds of pre/post-roll.");
  return {start:Math.max(0,cue.start-pre),end:Math.min(86400,cue.end+post)};
}

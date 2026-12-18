import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "./NativeBridge";
import { editProductionDocument, insertVocalCue } from "./productionWorkflows";
import { productionLibrary, readProductionText, runProductionTask } from "./productionJobs";
import { parseTimedLyrics, type LyricCue, type VocalSource } from "../utils/productionDocument";
import { acceptanceMatches, emptyDialogue, parseLineDirection, type DialogueTake } from "../utils/dialogue";
import { canReviewSource } from "../utils/dialogueCueSheet";
import { revisionMatches } from "../utils/dialogueVariants";
import { getProjectActivation } from "../utils/projectLifetime";
import { alignmentLanguage, alignmentWords, parsePartialWordAlignment, parseReviewedStarts, parseWordAlignment,
  type DialogueWordAlignment, type PartialWordAlignment } from "../utils/speechWordTiming";

const state=()=>useDAWStore.getState();
export async function importDialogueSubtitles(path:string,shift:number,characterId:string,language:string){
  const before=state().productionDocument,activation=getProjectActivation();
  if(!Number.isFinite(shift)||shift<0||shift>86400)throw new Error("Choose a nonnegative subtitle timeline offset.");
  const cues=parseTimedLyrics(await readProductionText(path),"srt").map(c=>({...c,kind:"speech" as const,start:c.start+shift,end:c.end+shift,dialogue:{...emptyDialogue(),characterId,language}}));
  if(activation!==getProjectActivation()||before!==state().productionDocument)throw new Error("The project/cues changed during subtitle import.");
  editProductionDocument({...before,cues:[...before.cues,...cues]},"Import dialogue subtitles");
}
export function saveDialogueCue(cue:LyricCue){
  const document=state().productionDocument;
  editProductionDocument({...document,cues:document.cues.map(c=>c.id===cue.id?cue:c)},"Edit dialogue cue");
}
export function saveLineDirection(cue: LyricCue, activation: ReturnType<typeof getProjectActivation>, direction: string) {
  const { productionDocument: doc, cueDrafts } = state();
  if (activation !== getProjectActivation() || !doc.cues.includes(cue) || cue.kind !== "speech" || !cue.dialogue)
    throw new Error("The project or line changed. Reopen the line before saving direction.");
  if (cueDrafts.has(cue.id)) throw new Error("Save the pending dialogue edits before saving direction.");
  const normalized = parseLineDirection(direction);
  if (normalized === cue.dialogue.direction) return;
  const next = { ...cue, dialogue: { ...cue.dialogue, direction: normalized } };
  const cues = doc.cues.map(line => line === cue ? next : line);
  editProductionDocument({ ...doc, cues }, "Edit line direction");
}
export function wordTake(cueId: string, takeId: string) {
  const doc = state().productionDocument;
  const cue = doc.cues.find(c => c.id === cueId);
  const dialogue = cue?.dialogue;
  const take = dialogue?.takes.find(t => t.id === takeId);
  const voice = doc.voices.find(v => v.id === take?.voiceId);
  if(!cue || !dialogue || !take || !voice) throw new Error("Choose a retained dialogue take.");
  const measured = take.offset === 0 && take.duration === voice.speech?.duration ? voice.speech.wordOnsets : undefined;
  return {doc, cue, dialogue, take, voice, measured, activation: getProjectActivation()};
}

export function currentWordTake(original: ReturnType<typeof wordTake>) {
  if(original.activation!==getProjectActivation() || original.doc!==state().productionDocument || state().cueDrafts.has(original.cue.id)) {
    throw new Error("The project or take changed. Open its word timing again.");
  }
}

export async function dialogueTakeAudition(cueId: string, takeId: string) {
  const target = wordTake(cueId, takeId);
  const {take, voice} = target;
  if (voice.channelSource) {
    await productionLibrary("speechAlignmentVerify", {filePath: voice.filePath, sourceSha256: voice.channelSource.monoSha256});
    currentWordTake(target);
    if (state().productionCueId !== cueId) throw new Error("The selected dialogue cue changed before audition.");
  }
  return {filePath: voice.filePath, start: take.offset, end: take.offset + take.duration};
}

export function estimateDialogueWords(target: ReturnType<typeof wordTake>): Promise<DialogueWordAlignment>;
export function estimateDialogueWords(target: ReturnType<typeof wordTake>, allowPartial: true): Promise<DialogueWordAlignment | PartialWordAlignment>;
export async function estimateDialogueWords(target: ReturnType<typeof wordTake>, allowPartial = false) {
  const {cue,dialogue,take,voice,measured} = target;
  if (state().cueDrafts.has(cue.id)) throw new Error("Save the dialogue script before alignment.");
  currentWordTake(target);
  if (measured) throw new Error("This take already has measured voice timings.");
  const language=alignmentLanguage(dialogue.language);
  if (!language || !/\.(wav|flac)$/i.test(voice.filePath)
    || take.duration < .5 || take.duration > 20) {
    throw new Error("Choose an English, Spanish or German cue and a 0.5–20 second WAV or FLAC take.");
  }
  const text=cue.text.trim();
  alignmentWords(text,language);
  const expectedHash = voice.speech?.sha256 ?? voice.design?.origin.sampleSha256 ?? voice.channelSource?.monoSha256;
  const result=await runProductionTask("dialogueAlignWords",{filePath:voice.filePath,offset:take.offset,duration:take.duration,
    text, language, ...(allowPartial ? {allowPartial: true} : {}), ...(expectedHash?{expectedSha256:expectedHash}:{})});
  currentWordTake(target);
  const alignment = allowPartial && result.partial === true ? parsePartialWordAlignment(result, take, expectedHash)
    : parseWordAlignment(result, take, expectedHash);
  if(alignment.text!==text || alignment.language!==language)throw new Error("The aligner returned another script or language.");
  return alignment;
}

export async function alignDialogueWords(cueId: string, takeId: string) {
  const target = wordTake(cueId,takeId), {doc,dialogue,take} = target;
  const alignment = await estimateDialogueWords(target);
  currentWordTake(target);
  const {reviewedWordStarts:_previous, manualWordTiming:_previousManual,...base}=take;
  editProductionDocument({...doc,cues:doc.cues.map(c=>c.id===cueId?{...c,dialogue:{...dialogue,
    takes:dialogue.takes.map(t=>t.id===takeId?{...base,alignment}:t)}}:c)},"Align dialogue words to recording");
}

export async function verifyDialogueWordSource(cueId: string, takeId: string, sha256: string) {
  const target=wordTake(cueId,takeId), manual=target.take.manualWordTiming, alignment=target.take.alignment ?? manual;
  if (!alignment || alignment.sourceSha256!==sha256 || alignment.text!==target.cue.text.trim()
    || (manual && manual.characterId !== target.dialogue.characterId)
    || alignmentLanguage(target.dialogue.language)!==alignment.language) throw new Error("Review the saved script and speaker for this take again.");
  await productionLibrary("speechAlignmentVerify",{filePath:target.voice.filePath,sourceSha256:sha256});
  currentWordTake(target);
}

function editWordStart(target: ReturnType<typeof wordTake>, index: number, at: number) {
  const {doc,cue,dialogue,take,measured}=target, words=measured??take.alignment?.words;
  if (!words || !Number.isInteger(index) || !words[index]) throw new Error("Choose a word in this take.");
  const starts = take.reviewedWordStarts?.slice() ?? words.map(w => w.at);
  if (starts[index] === at) return;
  starts[index] = at;
  const checked = parseReviewedStarts(starts, words, take.duration);
  const { reviewedWordStarts: _previous, ...base } = take;
  const updated = checked.every((time, i) => time === words[i].at) ? base : {...base, reviewedWordStarts: checked};
  editProductionDocument({...doc, cues: doc.cues.map(c => c.id !== cue.id ? c : {...c,
    dialogue: {...dialogue, takes: dialogue.takes.map(t => t.id === take.id ? updated : t)},
  })}, "Adjust dialogue word timing");
}
export function setDialogueWordStart(cueId: string, takeId: string, requestId: string, index: number, at: number) {
  const target=wordTake(cueId,takeId);
  if(!target.measured||target.voice.speech?.requestId!==requestId)throw new Error("Reopen the original stock speech take to adjust its words.");
  editWordStart(target,index,at);
}
export async function setEstimatedWordStart(cueId: string, takeId: string, sha256: string, index: number, at: number) {
  const target=wordTake(cueId,takeId);
  await verifyDialogueWordSource(cueId,takeId,sha256);
  currentWordTake(target);
  const manual=target.take.manualWordTiming;
  if (manual) {
    if (!Number.isInteger(index) || index < 0 || index >= manual.starts.length) throw new Error("Choose a marked word.");
    if (manual.starts[index] === at) return;
    const candidate = [...manual.starts];
    candidate[index] = at;
    const starts = parseReviewedStarts(candidate, manual.starts, target.take.duration);
    const takes = target.dialogue.takes.map(t => t.id === takeId ? {...t, manualWordTiming: {...manual, starts}} : t);
    const cues = target.doc.cues.map(c => c.id === cueId ? {...c, dialogue: {...target.dialogue, takes}} : c);
    editProductionDocument({...target.doc, cues}, "Adjust manually marked word");
    return;
  }
  editWordStart(target,index,at);
}
export async function locateEstimatedWord(cueId: string,takeId: string,index: number) {
  const target=wordTake(cueId,takeId), {alignment,manualWordTiming} = target.take;
  const at = manualWordTiming?.starts[index] ?? target.take.reviewedWordStarts?.[index] ?? alignment?.words[index]?.at;
  const hash = manualWordTiming?.sourceSha256 ?? alignment?.sourceSha256;
  if(!hash || at === undefined)throw new Error("Choose a word in the aligned take.");
  await verifyDialogueWordSource(cueId,takeId,hash);
  currentWordTake(target);
  await state().seekTo(target.cue.start+at);
}
export async function attachDialogueTake(cueId:string,input:{voiceId:string}|{filePath:string;label:string;rights:VocalSource["rights"];evidence:string;offset?:number;duration?:number},capture?:{start:number;end:number;current:()=>boolean}){
  const before=state().productionDocument,activation=getProjectActivation(),cue=before.cues.find(c=>c.id===cueId);
  if(!cue||cue.kind!=="speech")throw new Error("Save a speech cue before attaching a take.");
  const retained="voiceId" in input?before.voices.find(v=>v.id===input.voiceId):undefined;
  if("voiceId" in input&&!retained)throw new Error("Choose an existing vocal source.");
  const filePath=retained?.filePath??("filePath" in input?input.filePath:"");
  const info=await nativeBridge.importMediaFile(filePath);
  if(activation!==getProjectActivation()||before!==state().productionDocument)throw new Error("The project/cue changed while preparing this take.");
  if(!info?.filePath||!Number.isFinite(info.duration)||info.duration<=0||!Number.isFinite(info.sampleRate)||info.sampleRate<8000)throw new Error("Take audio is unavailable.");
  if (capture) {
    const boundary = (time: number) => Math.ceil(time * info.sampleRate - 1e-6);
    const expectedFrames = boundary(capture.end) - boundary(capture.start);
    if (!capture.current() || Math.round(info.duration * info.sampleRate) !== expectedFrames) {
      throw new Error("The recording was interrupted or did not span the saved cue.");
    }
  }
  const offset="offset" in input?input.offset??0:0,duration=capture?Math.min(info.duration,capture.end-capture.start):"duration" in input?input.duration??info.duration:info.duration;
  if(!Number.isFinite(offset)||!Number.isFinite(duration)||offset<0||duration<=0||offset+duration>info.duration+1/info.sampleRate)throw new Error("The selected take window exceeds the recording.");
  const voice:VocalSource=retained??{id:crypto.randomUUID(),name:"label" in input?input.label.trim():"Take",filePath:info.filePath,rights:"rights" in input?input.rights:"self",evidence:"evidence" in input?input.evidence.trim():""};
  const take:DialogueTake={id:crypto.randomUUID(),voiceId:voice.id,label:voice.name,offset,duration};
  const d=cue.dialogue??emptyDialogue();
  editProductionDocument({...before,voices:retained?before.voices:[...before.voices,voice],cues:before.cues.map(c=>c.id===cue.id?{...c,dialogue:{...d,takes:[...d.takes,take],status:d.accepted?d.status:"recorded"}}:c)},"Attach retained dialogue take", capture?.current);
  return take.id;
}
export function acceptDialogueTake(cueId: string, takeId: string) {
  const { productionDocument: doc, cueDrafts } = state();
  const cue = doc.cues.find(c => c.id === cueId);
  const dialogue = cue?.dialogue;
  const take = dialogue?.takes.find(t => t.id === takeId);
  if (!cue || !dialogue || !take) throw new Error("Choose a retained dialogue take.");
  if (cueDrafts.has(cueId)) throw new Error("Save the dialogue line before approving a take.");
  if (cue.translation && !revisionMatches(doc.cues.find(c => c.id === cue.translation!.source.id), cue.translation))
    throw new Error("Review the changed source before approving this translation.");
  if (!canReviewSource(cue, doc.voices.find(v => v.id === take.voiceId), doc.speechPreparation))
    throw new Error("Choose or generate a take for the current words, speaker and language.");
  const accepted = {
    takeId, text: cue.text, start: cue.start, end: cue.end, characterId: dialogue.characterId, language: dialogue.language,
  };
  saveDialogueCue({ ...cue, voiceId: take.voiceId, dialogue: { ...dialogue, status: "approved", accepted } });
}
export async function insertAcceptedDialogue(cueId:string,destination:string,independent=false){
  const cue=state().productionDocument.cues.find(c=>c.id===cueId),d=cue?.dialogue,take=d?.takes.find(t=>t.id===d.accepted?.takeId);
  if(!cue||!d||!take||d.status!=="approved"||!acceptanceMatches(cue,d))throw new Error("Review and accept a take for the current cue first.");
  if(take.duration>cue.end-cue.start+1e-7)throw new Error("The accepted take is longer than the cue. Extend cue timing and re-accept it; speech is never cut automatically.");
  await insertVocalCue(cueId,destination,{offset:take.offset,duration:take.duration},independent);
}

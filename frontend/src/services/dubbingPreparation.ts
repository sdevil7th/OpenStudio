import {forSpeechLine} from "../utils/speechPreparation";
import { speechRequestCue } from "../utils/speechControls";
import type { LyricCue, ProductionDocument } from "../utils/productionDocument";
import { cloneReferenceSignature, type CharacterVoiceBinding } from "../utils/characterVoice";
import {parseSpeechProvenance,type SpeechProvenance} from "../utils/speechSynthesis";
import type { SpeechPreparation } from "../utils/speechPreparation";
import { bindingFor, languageOf, sourceRevision } from "../utils/dialogueVariants";
import { primaryLanguage, supportsTranslation, translationModels, type TranslationAttribution, type TranslationProvider } from "../utils/cueTranslation";
import {useDAWStore} from "../store/useDAWStore";
import {editProductionDocument} from "./productionWorkflows";
import {checkCharacterVoice} from "./characterVoice";
import {productionLibrary,runProductionTask} from "./productionJobs";
import {getProjectActivation} from "../utils/projectLifetime";
import {isDialogueLanguage,emptyDialogue} from "../utils/dialogue";
import {cloneEngines,engineLanguage,engineLanguageTag} from "../utils/cloneLanguages";
import {parseSpeechPreparation,prepareSpeech,validatePhraseAnchors,type PhraseAnchor} from "../utils/speechPreparation";
const state=()=>useDAWStore.getState();
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export function savePronunciations(lines:string) {
 const dictionary=lines.split(/\r?\n/).filter(l=>l.trim()).map(line=>{const parts=line.split("|").map(s=>s.trim());if(parts.length!==3)throw Error("Use language | written text | spoken spelling on each line.");return {language:parts[0],from:parts[1],to:parts[2]};});
 const scoped=(state().productionDocument.speechPreparation?.dictionary??[]).filter(e=>e.lineId||e.characterId||e.occurrence);
 const speechPreparation=parseSpeechPreparation({version:1,dictionary:[...dictionary,...scoped]});editProductionDocument({...state().productionDocument,speechPreparation},"Edit project pronunciation dictionary");
}
export function applyPhraseAnchors(cueId:string,anchors:PhraseAnchor[]) {
 const document=state().productionDocument,cue=document.cues.find(c=>c.id===cueId);
 if(!cue||cue.kind!=="speech"||cue.voiceId||cue.dialogue?.takes.length||cue.dialogue?.accepted)throw Error("Phrase preparation needs an unrecorded saved speech cue. Retained takes must stay with their original cue.");
 validatePhraseAnchors(anchors,cue);
 const cues=anchors.map(a=>({...cue,...a,id:crypto.randomUUID(),voiceId:"",...(cue.dialogue?{dialogue:{...cue.dialogue,...emptyDialogue(),characterId:cue.dialogue.characterId,language:cue.dialogue.language,notes:cue.dialogue.notes}}:{})}));
 editProductionDocument({...document,cues:document.cues.flatMap(c=>c.id===cueId?cues:[c])},"Apply reviewed speech phrase anchors");
}
export const translationModel = translationModels.opus;
export interface CueTranslationDraft {
 sourceText: string;
 sourceLanguage: string;
 sourceStart: number;
 sourceEnd: number;
 target: string;
 text: string;
 reviewed: boolean;
 attribution?: TranslationAttribution;
 provider?: TranslationProvider;
}
export function setTranslationDraft(id: string, draft?: CueTranslationDraft) {
 const translationDrafts = new Map(state().translationDrafts);
 if (draft) translationDrafts.set(id, draft);
 else translationDrafts.delete(id);
 useDAWStore.setState({translationDrafts});
}

export async function draftCueTranslation(cueId: string, provider: TranslationProvider, target: string) {
 const captured = state().productionDocument.cues.find(c => c.id === cueId);
 const activation = getProjectActivation();
 const sourceLanguage = captured?.dialogue?.language;
 if (!captured || captured.kind !== "speech" || !sourceLanguage || !supportsTranslation(provider, sourceLanguage, target) || captured.text.length > 600) {
   throw Error(provider === "opus" ? "Save an English speech cue of up to 600 characters first." : "Save a speech cue with supported source and target languages first.");
 }
 const result = await runProductionTask("cueTranslate", {text: captured.text, sourceLanguage, targetLanguage: target, provider});
 const current = state().productionDocument.cues.find(c => c.id === cueId);
 if (activation !== getProjectActivation() || !current || current.text !== captured.text || current.start !== captured.start ||
     current.end !== captured.end || current.dialogue?.language !== sourceLanguage) throw Error("The cue changed. Generate a new translation draft.");
 const translationModel = translationModels[provider];
 if (result.sourceLanguage !== primaryLanguage(sourceLanguage) || result.targetLanguage !== target || result.model !== translationModel.id || result.revision !== translationModel.revision ||
     typeof result.text !== "string" || !result.text.trim() || result.text.length > 8000) throw Error("The translation draft could not be verified.");
 return result.text;
}
export function draftSpanishTranslation(cueId: string) {
 return draftCueTranslation(cueId, "opus", "es");
}
export function createReviewedTranslation(cueId:string,sourceText:string,translatedText:string,language:string,attribution?: TranslationAttribution) {
 const document=state().productionDocument,cue=document.cues.find(c=>c.id===cueId);
 if(!cue||cue.kind!=="speech"||cue.text!==sourceText||!translatedText.trim()||translatedText.length>8000||!isDialogueLanguage(language)||language==="und")throw Error("Review the current source cue, target text and an explicit target language.");
 if (attribution && (primaryLanguage(cue.dialogue?.language ?? "") !== attribution.source || language !== attribution.target ||
     !supportsTranslation(attribution.provider, attribution.source, language))) throw Error("Review the source and target languages again.");
 const model = attribution && translationModels[attribution.provider];
 const provenance = model ? ` Drafted with ${model.id} @ ${model.revision}.` : "";
 if(cue.translation)throw Error("Choose the original source line to create another translation.");
 if(languageOf(cue)===language.toLowerCase())throw Error("Choose a different target language.");
 const selected=!document.cues.some(c=>c.translation?.source.id===cue.id&&languageOf(c)===language.toLowerCase()&&c.translation.selected);
 const translated={...cue,voiceOverride:undefined,translation:{source:sourceRevision(cue),selected,...(model?{model}:{})},id:crypto.randomUUID(),text:translatedText.trim(),voiceId:"",dialogue:{...emptyDialogue(),characterId:cue.dialogue?.characterId??"",language,notes:`Reviewed translation of cue ${cue.id}.${provenance} Source: ${cue.text}`.slice(0,4000)}};
 editProductionDocument({...document,cues:[...document.cues,translated]},"Create reviewed translated speech cue",
   undefined, { from: cue.id, to: translated.id });
 return translated.id;
}
export function reviewTranslation(cueId:string,unlink=false,sourceId?:string) {
 const document=state().productionDocument, cue=document.cues.find(c=>c.id===cueId);
 const root=document.cues.find(c=>c.id===(sourceId??cue?.translation?.source.id));
 if(!cue?.dialogue||!root||root.translation||root.kind!=="speech"||root.id===cue.id||!unlink&&languageOf(cue)===languageOf(root))throw Error("Choose a source line in another language.");
 const cues=document.cues.map(c=>{
   if(c.id===cueId){
     if(unlink){const {translation,...independent}=c;void translation;return independent;}
     return {...c,translation:{...c.translation,source:sourceRevision(root),selected:true}};
   }
   if(!unlink&&c.translation?.source.id===root.id&&languageOf(c)===languageOf(cue)&&c.translation.selected)return {...c,translation:{...c.translation,selected:false}};
   return c;
 });
 editProductionDocument({...document,cues},unlink?"Unlink translated cue":"Review and select translation");
}
export interface SpeechBatchEntry {options:Record<string,unknown>;snapshot:{cue:unknown;binding:unknown;dictionary:unknown};state:string;error:string;}
export interface SpeechBatch {version:1;batchId:string;projectId:string;createdAt:number;groupId?:string;groupIndex?:number;groupCount?:number;entries:SpeechBatchEntry[];}
export function parseSpeechBatch(raw:unknown):SpeechBatch {
 const b=raw as SpeechBatch;
 const identity=(v:unknown):v is string=>typeof v==="string"&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(v);
 if(!b||b.version!==1||!identity(b.batchId)||!identity(b.projectId)||!Array.isArray(b.entries)||!b.entries.length||b.entries.length>16||!Number.isFinite(b.createdAt))throw Error("Invalid retained speech batch.");
 const ids=new Set();for(const e of b.entries){if(!e||!e.snapshot||!e.options||e.options.projectId!==b.projectId||!identity(e.options.requestId)||ids.has(e.options.requestId)||!["queued","running","done","error","cancelled","interrupted"].includes(e.state)||typeof e.error!=="string")throw Error("Invalid batch cue state.");ids.add(e.options.requestId);}
 return structuredClone(b);
}
const snapshot=(cue:unknown,binding:unknown)=>({cue,binding,dictionary:state().productionDocument.speechPreparation??null});
function spokenInput(cue:LyricCue,b:CharacterVoiceBinding,dictionary?:SpeechPreparation) {
 const script=prepareSpeech(cue.text.trim(),b.language,b.provider,forSpeechLine(dictionary,cue.id,cue.dialogue?.characterId),b.provider==="windows-local"?b.delivery?.emphasis:undefined,b.provider==="windows-local"?b.delivery?.pauseMs:undefined);
 return {text:cue.text,start:cue.start,end:cue.end,character:cue.dialogue?.characterId,language:languageOf(cue),binding:b,spoken:script?.spokenText??cue.text.trim()};
}
function matchingInput(s:SpeechProvenance, input:ReturnType<typeof spokenInput>, signature?:string) {
 const b=input.binding;
 if(s.fit||s.narration||s.provider!==b.provider||s.voiceId!==b.voiceId||s.rate!==b.rate||(s.pitch??1)!==b.pitch||
    s.cue.text!==input.text||Math.abs(s.cue.start-input.start)>1e-9||Math.abs(s.cue.end-input.end)>1e-9||
    s.cue.assignment?.characterId!==input.character||(s.cue.assignment?.language.toLowerCase()??"und")!==input.language||
    (s.script?.spokenText??s.text)!==input.spoken)return false;
 return b.provider!=="windows-local" ? signature===(b.requestSignature??b.referenceSignature)&&engineLanguageTag(b.provider,s.language)===b.language&&s.modelRevision===cloneEngines[b.provider].revision :
   s.language===b.language&&(s.script?.emphasis??"none")===(b.delivery?.emphasis??"none")&&(s.script?.pauseMs??0)===(b.delivery?.pauseMs??0)&&!s.script?.wordCues?.length&&!s.script?.phoneme;
}
async function outstandingInputs(document:ProductionDocument) {
 const pending=new Map<string,ReturnType<typeof spokenInput>>();
 for(const cue of document.cues){
   const b=bindingFor(cue,document.characters?.find(ch=>ch.id===cue.dialogue?.characterId));
   if(cue.kind==="speech"&&b)pending.set(cue.id,spokenInput(cue,b,document.speechPreparation));
 }
 for(const {speech} of document.voices){
   const input=speech&&pending.get(speech.cue.id);
   if(input&&speech&&matchingInput(speech,input,speech.clone?await cloneReferenceSignature(speech.clone):undefined))pending.delete(speech.cue.id);
 }
 return pending;
}
export async function changedSpeechCues(document:ProductionDocument){return [...(await outstandingInputs(document)).keys()];}
export async function prepareSpeechGroups(ids:string[]) {
 if(!ids.length || new Set(ids).size!==ids.length)throw Error("Select distinct speech cues before preparing a batch.");
 const activation=getProjectActivation(),document=state().productionDocument,groups:SpeechBatch[]=[],groupId=crypto.randomUUID();
 const existing=await speechBatchList();
 if(existing.length+Math.ceil(ids.length/16)>32)throw Error("This selection exceeds the 32 retained batch journals. Forget completed journals or select fewer lines.");
 for(let i=0;i<ids.length;i+=16){
   if(activation!==getProjectActivation()||document!==state().productionDocument)throw Error("Project changed. Prepared groups remain in batch history.");
   groups.push(await prepareSpeechBatch(ids.slice(i,i+16),{groupId,groupIndex:i/16,groupCount:Math.ceil(ids.length/16)}));
 }
 return groups;
}
export async function prepareSpeechBatch(cueIds:string[],group?:{groupId:string;groupIndex:number;groupCount:number}) {
 const document=state().productionDocument,projectId=state().projectPersistentId,activation=getProjectActivation();
 if(!cueIds.length||cueIds.length>16||new Set(cueIds).size!==cueIds.length)throw Error("Choose 1–16 distinct saved speech cues.");
 const entries=[];
 for(const cueId of cueIds){
  const cue=document.cues.find(c=>c.id===cueId);if(!cue||cue.kind!=="speech")throw Error("Batch contains an unavailable speech cue.");
  const resolved=await checkCharacterVoice(cueId);if(!resolved.ready)throw Error(resolved.reason);
  const b=resolved.binding,language=b.provider!=="windows-local"?engineLanguage(b.provider,b.language)!.name:b.language;
  if(b.provider!=="windows-local"&&cue.text.trim().length>cloneEngines[b.provider].maxChars)throw Error("Split cue "+cue.id+" before generating with "+cloneEngines[b.provider].name+" (maximum "+cloneEngines[b.provider].maxChars+" characters).");
  const script=prepareSpeech(cue.text.trim(),b.language,b.provider,forSpeechLine(document.speechPreparation,cue.id,cue.dialogue?.characterId),resolved.provider==="windows-local"?resolved.binding.delivery?.emphasis:undefined,resolved.provider==="windows-local"?resolved.binding.delivery?.pauseMs:undefined);
  const captured = speechRequestCue(cue);
  const options={provider:b.provider,cue:captured,text:cue.text.trim(),voiceId:b.voiceId,language,rate:b.rate,pitch:b.pitch,...(script?{script}:{}),...(resolved.provider!=="windows-local"?{...(resolved.provider==="qwen3-local"?{}:{modelRevision:cloneEngines[resolved.provider].revision}),referenceId:resolved.reference.id,referenceHash:resolved.reference.sha256,...(resolved.reference.transcript?{transcriptRevision:resolved.reference.transcript.revision}:{})}:{})};
  entries.push({options,snapshot:snapshot(captured,b)});
 }
 if(document!==state().productionDocument||activation!==getProjectActivation())throw Error("Project or dialogue changed during batch preparation.");
 const reply=await productionLibrary("speechBatchCreate",{projectId,batchId:crypto.randomUUID(),entries,...group});
 return parseSpeechBatch(reply.batch);
}
export async function speechBatchList(){const reply=await productionLibrary("speechBatchList",{projectId:state().projectPersistentId});if(!Array.isArray(reply.batches))throw Error("Invalid batch list.");return reply.batches as Array<{batchId:string;modifiedAt:number;groupId?:string;groupIndex?:number;groupCount?:number}>;}
export async function inspectSpeechBatch(batchId:string){return parseSpeechBatch((await productionLibrary("speechBatchGet",{projectId:state().projectPersistentId,batchId})).batch);}
async function validateBatch(batch:SpeechBatch){
 const activation=getProjectActivation(),document=state().productionDocument;
 if(batch.projectId!==state().projectPersistentId||state().globalLocked)throw Error("Open and unlock the original project before resuming its batch.");
 for(const entry of batch.entries){
  if(entry.state==="done")continue;
  const cue=document.cues.find(c=>c.id===(entry.snapshot.cue as {id:string})?.id),binding=bindingFor(cue,document.characters?.find(c=>c.id===cue?.dialogue?.characterId));
  if(!cue||!binding||!entry.snapshot.binding||canonical(spokenInput(cue,binding,document.speechPreparation))!==canonical(spokenInput(entry.snapshot.cue as LyricCue,entry.snapshot.binding as CharacterVoiceBinding,entry.snapshot.dictionary as SpeechPreparation|undefined)))throw Error("A saved cue, character binding or pronunciation dictionary changed. Prepare a new batch explicitly.");
  const resolved=await checkCharacterVoice(cue.id);if(!resolved.ready)throw Error(resolved.reason);
 }
 if(activation!==getProjectActivation()||document!==state().productionDocument)throw Error("Project or dialogue changed during batch review.");
}
export async function runSpeechBatch(batch:SpeechBatch){await validateBatch(batch);return parseSpeechBatch((await runProductionTask("speechBatchRun",{projectId:batch.projectId,batchId:batch.batchId,entries:batch.entries})).batch);}
export async function runSpeechGroups(batch:SpeechBatch,onProgress?:(current:SpeechBatch)=>void) {
 if(!batch.groupId)return runSpeechBatch(batch);
 const activation=getProjectActivation(),list=(await speechBatchList()).filter(b=>b.groupId===batch.groupId).sort((a,b)=>a.groupIndex!-b.groupIndex!);
 if(list.length!==batch.groupCount||list.some((g,i)=>g.groupIndex!==i||g.groupCount!==batch.groupCount))throw Error("The prepared scene is incomplete. Inspect the retained groups individually.");
 let last=batch;
 for(const g of list){
   if(activation!==getProjectActivation())throw Error("The project changed before the next group.");
   last=await inspectSpeechBatch(g.batchId);
   if(activation!==getProjectActivation())throw Error("The project changed while opening a group.");
   onProgress?.(last);
   if(last.entries.some(e=>e.state!=="done")){
     try { last=await runSpeechBatch(last); }
     catch(error){
       if(activation===getProjectActivation()){
         const stopped=await inspectSpeechBatch(last.batchId);
         if(activation===getProjectActivation())onProgress?.(stopped);
       }
       throw error;
     }
     if(activation!==getProjectActivation())throw Error("The project changed during scene generation.");
     onProgress?.(last);
   }
   if(last.entries.some(e=>e.state!=="done"))break;
 }
 return last;
}
export async function changedSceneQueue(document:ProductionDocument){
 const projectId=state().projectPersistentId,activation=getProjectActivation(),pending=await outstandingInputs(document);
 const unchanged=()=>activation===getProjectActivation()&&state().productionDocument===document;
 let cursor="";
 while(pending.size){
   if(!unchanged())throw Error("The project changed during queue review.");
   const page=await productionLibrary("speechHistory",{projectId,pageSize:16,cursor,completedInputs:true});
   if(!Array.isArray(page.jobs))throw Error("Invalid retained speech history.");
   for(const job of page.jobs){
     const s=parseSpeechProvenance(job), input=pending.get(s.cue.id);
     if(input&&matchingInput(s,input,s.clone?await cloneReferenceSignature(s.clone):undefined))pending.delete(s.cue.id);
   }
   if(!page.nextCursor)break;
   if(typeof page.nextCursor!=="string"||cursor&&page.nextCursor>=cursor)throw Error("Invalid history cursor.");
   cursor=page.nextCursor;
 }
 if(!unchanged())throw Error("The project changed during queue review.");
 return [...pending.keys()];
}
export async function retrySpeechBatch(batch:SpeechBatch){await validateBatch(batch);return parseSpeechBatch((await productionLibrary("speechBatchRetry",{projectId:batch.projectId,batchId:batch.batchId})).batch);}
export async function forgetSpeechBatch(batchId:string){await productionLibrary("speechBatchForget",{projectId:state().projectPersistentId,batchId});}

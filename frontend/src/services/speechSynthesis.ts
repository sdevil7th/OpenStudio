import { recordingInProgress } from "../utils/recordingStop";
import {forSpeechLine} from "../utils/speechPreparation";
import {prepareSpeech,type SpeechScript} from "../utils/speechPreparation";
import {useDAWStore} from "../store/useDAWStore";
import {getProjectEpoch,getProjectActivation} from "../utils/projectLifetime";
import {isClipEditLocked} from "../utils/clipEditLock";
import {commandManager} from "../store/commands";
import {parseCloneReference,parseSpeechHistory,parseSpeechResult,parseSpeechVoices,type CloneReference,type SpeechResult} from "../utils/speechSynthesis";
import {editProductionDocument,insertVocalCue} from "./productionWorkflows";
import {productionLibrary,runProductionTask} from "./productionJobs";
import {nativeBridge} from "./NativeBridge";
import {cloneEngines,engineLanguage,needsReferenceWords,type CloneEngine,type IndicEngine,type OutputLanguageTag} from "../utils/cloneLanguages";
import {isOriginalSpeechCue,languageMatches,speechRequestCue,speechTimingPlan} from "../utils/speechControls";

const state=()=>useDAWStore.getState();
function unlocked(){const s=state();if(s.isProjectLoading||recordingInProgress(s)||s.projectRestoreError||commandManager.isBusy()||isClipEditLocked(s))throw new Error("Finish the current edit or unlock this project.");}
export async function installedSpeechVoices(){return parseSpeechVoices(await productionLibrary("speechVoices",{}));}
export async function setupStockSpeech(installParent=""){
  const result=parseSpeechVoices(await runProductionTask("speechStockSetup",{confirmed:true,...(installParent?{installParent}:{})}));
  if(!result.available)throw Error(result.reason||"The stock voice installation did not finish.");
  return result;
}
export async function speechHistoryPage(cursor="",cueId=""){
 const projectId=state().projectPersistentId,activation=getProjectActivation();
 const r=await productionLibrary("speechHistory",{projectId,pageSize:32,cursor,cueId});
 if(activation!==getProjectActivation()||projectId!==state().projectPersistentId)throw Error("The active speech history changed.");
 return {jobs:parseSpeechHistory(r.jobs),next:typeof r.nextCursor==="string"?r.nextCursor:""};
}
export async function speechHistory(){const projectId=state().projectPersistentId;return parseSpeechHistory((await productionLibrary("speechHistory",{projectId})).jobs);}
export async function inspectSpeechResult(requestId:string):Promise<SpeechResult>{
  const projectId=state().projectPersistentId,epoch=getProjectEpoch();const result=parseSpeechResult((await productionLibrary("speechGet",{projectId,requestId})).job);
  if(epoch!==getProjectEpoch()||projectId!==state().projectPersistentId||result.projectId!==projectId||result.requestId!==requestId)throw new Error("This speech result belongs to another project/request.");return result;
}
export async function generateSpeech(cueId:string,voiceId:string,rate:number,pitch=1,language="",delivery?:Pick<SpeechScript,"emphasis"|"pauseMs"|"phoneme"|"wordCues">):Promise<SpeechResult>{
  unlocked();const projectId=state().projectPersistentId,epoch=getProjectEpoch(),cue=state().productionDocument.cues.find(c=>c.id===cueId);
  if(!cue||cue.kind!=="speech"||!cue.text.trim()||cue.text.length>1000||!voiceId||!Number.isFinite(rate)||rate<.75||rate>1.5||!Number.isFinite(pitch)||pitch<.8||pitch>1.2||language&&!languageMatches(cue.dialogue?.language,language))throw new Error("Save a Speech/dialogue cue with 1–1000 characters and choose a stock voice/rate.");
  const script=prepareSpeech(cue.text.trim(),language||cue.dialogue?.language||"und","windows-local",forSpeechLine(state().productionDocument.speechPreparation,cue.id,cue.dialogue?.characterId),delivery?.emphasis,delivery?.pauseMs,delivery?.phoneme,delivery?.wordCues);
  const result=parseSpeechResult((await runProductionTask("speechSynthesize",{...(script?{script}:{}),projectId,cue:speechRequestCue(cue),text:cue.text.trim(),voiceId,rate,pitch,...(language?{language}:{})})).job);
  if(JSON.stringify(result.script)!==JSON.stringify(script))throw Error("The speech engine returned different pronunciation or delivery controls.");
  if(epoch!==getProjectEpoch()||projectId!==state().projectPersistentId)throw new Error("Speech was retained in the original project's local history. Reopen that project to use it.");
  if(result.projectId!==projectId||result.voiceId!==voiceId||result.provider!=="windows-local"||(language&&result.language!==language))throw new Error("The stock engine returned a different voice, language or project.");
  return result; // A completed file never silently edits a cue or arrangement.
}
export async function generateNarration(paragraphId:string,text:string,voiceId:string,language:string):Promise<SpeechResult>{
  unlocked();const projectId=state().projectPersistentId,activation=getProjectActivation(),scriptText=text.trim();
  if(!scriptText||scriptText.length>1000||!voiceId)throw Error("Choose a stock voice and a paragraph of 1-1000 characters.");
  const script=prepareSpeech(scriptText,language,"windows-local",forSpeechLine(state().productionDocument.speechPreparation,paragraphId));
  const result=parseSpeechResult((await runProductionTask("speechSynthesize",{projectId,narration:{paragraphId},text:scriptText,voiceId,language,rate:1,pitch:1,...(script?{script}:{})})).job);
  if(activation!==getProjectActivation()||result.projectId!==projectId||result.narration?.paragraphId!==paragraphId||result.text!==scriptText||result.voiceId!==voiceId||result.language!==language)throw Error("The narration belongs to a different paragraph or project.");
  if(result.rate!==1||(result.pitch??1)!==1||JSON.stringify(result.script)!==JSON.stringify(script))throw Error("The narration engine returned different pronunciation or delivery controls.");
  return result;
}
export async function insertNarration(requestId:string,destination:string){
  unlocked();const activation=getProjectActivation(),start=state().transport.currentTime,doc=state().productionDocument;
  const result=await inspectSpeechResult(requestId);
  if(!result.narration || doc!==state().productionDocument || activation!==getProjectActivation()||start<0||start+result.duration>86400)throw Error("Choose a completed narration in the active project.");
  const voice=retainedSpeechVoice(result);
  const cue={id:result.narration.paragraphId,kind:"speech" as const,start,end:start+result.duration,text:result.text,voiceId:voice.id};
  return insertVocalCue(cue.id,destination,undefined,true,{cue,voice});
}
export async function fitSpeechResult(requestId:string):Promise<SpeechResult>{
  unlocked();const activation=getProjectActivation(),s=state(),before=s.productionDocument;
  const source=await inspectSpeechResult(requestId),cue=before.cues.find(c=>c.id===source.cue.id)??null;
  if(activation!==getProjectActivation()||before!==state().productionDocument)throw new Error("The project/cue changed while preparing timing fit.");
  const plan=speechTimingPlan(source,cue);if(!plan.canFit||!cue)throw new Error(plan.reason);
  const result=parseSpeechResult((await runProductionTask("speechFit",{projectId:s.projectPersistentId,sourceRequestId:source.requestId,sourceSha256:source.sha256,cue:speechRequestCue(cue)})).job);
  if(result.projectId!==s.projectPersistentId||result.fit?.sourceRequestId!==source.requestId||result.fit.sourceSha256!==source.sha256||result.cue.id!==cue.id||result.cue.text!==cue.text)throw new Error("Timing fit returned a different source/cue.");
  if(activation!==getProjectActivation())throw new Error("The fitted alternative remains in the original project's history. Reopen it to review.");
  return result; // Creating audio never auto-accepts a take or changes the arrangement.
}
function retainedSpeechVoice(result:SpeechResult,filePath=result.filePath) {
  const {filePath:unusedPath,projectId:unusedProject,state:unusedState,...speech}=result;void unusedPath;void unusedProject;void unusedState;
  return {id:crypto.randomUUID(),name:("Speech · "+result.voiceName+(result.fit?" · fitted":"")).slice(0,200),filePath,rights:"synthetic" as const,evidence:result.clone?.origin?"Local "+(result.provider === "windows-local" ? "stock voice" : cloneEngines[result.provider].name)+" synthesis from an original designed voice. VoiceDesign model revision: "+result.clone.origin.modelRevision+". Allowed use: "+result.clone.scope:result.clone?"Local "+(result.provider === "windows-local" ? "stock voice" : cloneEngines[result.provider].name)+" synthesis using an explicitly permitted reference. Allowed use: "+result.clone.scope:result.voiceId.startsWith("espeak-ng:") ? "Offline eSpeak NG stock speech. No speaker reference was used." : "Retained Microsoft stock voice recording. Original usage terms apply.",speech};
}
export async function adoptSpeechResult(requestId:string,linkOriginalCue:boolean | "extend"){
  unlocked();const epoch=getProjectEpoch(),activation=getProjectActivation(),projectId=state().projectPersistentId;const result=await inspectSpeechResult(requestId);
  const info=await nativeBridge.importMediaFile(result.filePath);
  if(!info?.filePath||!Number.isFinite(info.duration)||Math.abs(info.duration-result.duration)>1/result.sampleRate+.000001||info.sampleRate!==result.sampleRate)throw new Error("The retained speech media changed or could not be read.");
  if(epoch!==getProjectEpoch()||activation!==getProjectActivation()||projectId!==state().projectPersistentId)throw new Error("The project changed while preparing speech adoption.");unlocked();
  const s=state(),existing=s.productionDocument.voices.find(v=>v.speech?.requestId===requestId),cue=s.productionDocument.cues.find(c=>c.id===result.cue.id);
  if (linkOriginalCue && s.cueDrafts.has(result.cue.id)) throw new Error("Save or discard the original cue draft before retaining this reading on it.");
  if(linkOriginalCue && !isOriginalSpeechCue(result,cue,existing?.id))throw new Error("The original cue changed. Keep this result as a vocal source or generate the updated cue.");
  const extend = linkOriginalCue === "extend";
  if (extend && (!cue || s.productionCueId !== cue.id ||
      result.duration <= cue.end - cue.start || cue.start + result.duration > 86400)) {
    throw new Error("Select and save the original cue before extending its end to this reading.");
  }
  const voice=existing??retainedSpeechVoice(result,info.filePath);
  editProductionDocument({...s.productionDocument,voices:existing?s.productionDocument.voices:[...s.productionDocument.voices,voice],cues:linkOriginalCue?s.productionDocument.cues.map(c=>{
    if(c.id!==result.cue.id)return c;
    const end = extend ? c.start + result.duration : c.end;
    if(!c.dialogue)return {...c,end,voiceId:voice.id};
    const d=c.dialogue,takes=d.takes.some(t=>t.voiceId===voice.id)?d.takes:[...d.takes,{id:crypto.randomUUID(),voiceId:voice.id,label:voice.name,offset:0,duration:result.duration}];
    return {...c,end,voiceId:d.accepted?c.voiceId:voice.id,dialogue:{...d,takes,status:d.accepted?d.status:"recorded" as const}};
  }):s.productionDocument.cues},extend?"Extend cue and retain speech reading":linkOriginalCue?"Use generated speech on its saved cue":"Keep generated speech as a vocal source");
  return voice;
}
export async function forgetSpeechRequest(requestId:string){await productionLibrary("speechForget",{projectId:state().projectPersistentId,requestId});}
export interface CloningStatus {available:boolean;ready:boolean;reason:string;installed?:boolean;installPath?:string;freeDiskBytes?:number;installedModelBytes?:number;supportsCuda?:boolean;device?:"cpu"|"cuda"}
// Keep the original Qwen request shape for the default user installation.
// A custom path always names the engine whose destination was checked.
function cloningDestination(provider:CloneEngine,installParent:string) {
  return installParent ? {provider,installParent} : provider==="qwen3-local" ? {} : {provider};
}
export async function cloningStatus(provider:CloneEngine="qwen3-local",installParent=""):Promise<CloningStatus>{
  const r=await productionLibrary("speechCloneStatus",cloningDestination(provider,installParent));
  if(typeof r.available!=="boolean"||typeof r.ready!=="boolean"||r.ready&&!r.available||typeof r.reason!=="string"||r.reason.length>4000)throw new Error("Invalid local cloning status.");
  if(provider!=="qwen3-local" && r.ready && r.modelRevision!==cloneEngines[provider].revision)throw Error("This voice pack needs the matching model revision.");
  return{available:r.available,ready:r.ready,reason:r.reason,
    ...(typeof r.installed==="boolean"?{installed:r.installed}:{}),
    ...(typeof r.installPath==="string"&&r.installPath.length<=32768?{installPath:r.installPath}:{}),
    ...(typeof r.freeDiskBytes==="number"&&Number.isSafeInteger(r.freeDiskBytes)&&r.freeDiskBytes>=0?{freeDiskBytes:r.freeDiskBytes}:{}),
    ...(typeof r.installedModelBytes==="number"&&Number.isSafeInteger(r.installedModelBytes)&&r.installedModelBytes>=0?{installedModelBytes:r.installedModelBytes}:{}),
    ...(typeof r.supportsCuda==="boolean"?{supportsCuda:r.supportsCuda}:{}),
    ...(r.device==="cpu"||r.device==="cuda"?{device:r.device}:{})};
}
export type VoiceReferenceIssue = {id:string;error:string;damagedHash?:string};
export type VoiceDeletionTarget = CloneReference | VoiceReferenceIssue;
export async function cloningReferences(){
  const r=await productionLibrary("speechCloneList",{});
  if(!Array.isArray(r.references)||r.references.length>32||!Array.isArray(r.issues)||r.issues.length>32)throw new Error("Invalid local reference catalogue.");
  const refs=r.references.map(parseCloneReference),ids=new Set(refs.map(v=>v.id));if(ids.size!==refs.length)throw new Error("Duplicate local reference identity.");
  const issues:VoiceReferenceIssue[]=r.issues.map((v:unknown)=>{
    if(!v||typeof v!=="object"||!("id" in v)||typeof v.id!=="string"||!(/^[a-f0-9]{32}$/).test(v.id))throw new Error("Invalid unreadable reference identity.");
    if(ids.has(v.id))throw new Error("Duplicate local reference identity.");
    ids.add(v.id);
    const damagedHash="damagedHash" in v?v.damagedHash:undefined;
    if(damagedHash!==undefined && (typeof damagedHash!=="string"||!/^[a-f0-9]{64}$/.test(damagedHash)))throw new Error("Invalid protected recording fingerprint.");
    return{id:v.id,error:"This saved voice cannot be verified. Check the original account and recording.",damagedHash};
  });return{references:refs,issues};
}
/** A locked vault must not be mistaken for a failed model installation. */
export async function loadCloningPanel(provider:CloneEngine){
  const status=await cloningStatus(provider);
  const empty={references:[] as CloneReference[],issues:[] as VoiceReferenceIssue[]};
  if(!status.available)return {status,...empty,referenceError:""};
  try {
    return {status,...await cloningReferences(),referenceError:""};
  } catch(error) {
    const detail=error instanceof Error?error.message:String(error);
    return {status,...empty,referenceError:"Saved voices are unavailable. "+detail};
  }
}
export async function addCloningReference(options:{filePath:string;start:number;duration:number;label:string;rights:CloneReference["rights"];scope:string;evidence:string;confirmed:boolean}){
  unlocked();if(options.rights!=="self"&&options.rights!=="permission")throw Error("Save original designed samples through the voice design workflow.");if(!options.confirmed)throw new Error("Explicit synthetic-voice permission is required.");
  return parseCloneReference((await productionLibrary("speechCloneAdd",options)).reference);
}
export async function deleteCloningReference(target:VoiceDeletionTarget,confirmed:boolean){
  if(confirmed!==true||!/^[a-f0-9]{32}$/.test(target.id))throw Error("Confirm permanent deletion of this saved voice.");
  // Capture the reviewed row. Never look up a replacement by ID or send private permission details.
  if("sha256" in target){
    const ref=parseCloneReference(target);
    await productionLibrary("speechCloneDelete",{referenceId:ref.id,referenceHash:ref.sha256,
      previousLabel:ref.label,transcriptRevision:ref.transcript?.revision??0,confirmed:true});
  }else{
    if(!target.damagedHash||!/^[a-f0-9]{64}$/.test(target.damagedHash))throw Error("Reopen the voice library and check this recording.");
    await productionLibrary("speechCloneDelete",{referenceId:target.id,damagedHash:target.damagedHash,confirmed:true});
  }
}
export async function setupCloningRuntime(provider:CloneEngine="qwen3-local", device:"cpu"|"cuda"="cpu",sourcePath="",installParent=""){
  unlocked();
  if(provider==="qwen3-local"&&(device!=="cpu"||sourcePath))throw Error("Qwen3-TTS setup supports a CPU download only.");
  const options={confirmed:true,...cloningDestination(provider,installParent),
    ...(provider==="qwen3-local"?{}:{device,...(sourcePath?{sourcePath}:{})})};
  await runProductionTask("speechCloneSetup",options);
  return cloningStatus(provider);
}
export async function uninstallCloningRuntime(provider:IndicEngine,confirmed:boolean) {
  unlocked();
  if(!confirmed || (provider!=="indicf5-local"&&provider!=="banglabox-local"))throw Error("Confirm the voice pack to remove.");
  await runProductionTask("speechCloneUninstall",{provider,confirmed:true});
}
export async function generateClonedSpeech(cueId:string,reference:CloneReference,language:OutputLanguageTag="en",provider:CloneEngine="qwen3-local"){
  const cue=state().productionDocument.cues.find(c=>c.id===cueId);
  if(!cue || cue.kind!=="speech" || !languageMatches(cue.dialogue?.language,language))throw Error("Save a speech cue matching the selected output language.");
  return renderReferencedSpeech({cue:speechRequestCue(cue)},cue.text,reference,language,provider);
}
export async function generateClonedNarration(paragraphId:string,text:string,reference:CloneReference,language:OutputLanguageTag,provider:CloneEngine,seed?:number){
  return renderReferencedSpeech({narration:{paragraphId}},text,reference,language,provider,seed);
}
async function renderReferencedSpeech(source:{cue:{id:string}}|{narration:{paragraphId:string}},text:string,reference:CloneReference,language:OutputLanguageTag,provider:CloneEngine,seed?:number):Promise<SpeechResult>{
  unlocked();
  const projectId=state().projectPersistentId,epoch=getProjectEpoch(),ref=parseCloneReference(reference);
  const output=engineLanguage(provider,language), limits=cloneEngines[provider], words=text.trim();
  if(!output)throw Error("Choose a supported cloning output language.");
  if(!words || words.length>limits.maxChars)throw Error(`Use 1–${limits.maxChars} characters for ${limits.name}.`);
  if(needsReferenceWords(provider,ref))throw Error("Save the exact words spoken in this reference before using IndicF5.");
  const lineId="cue" in source?source.cue.id:source.narration.paragraphId;
  const script=prepareSpeech(words,language,provider,forSpeechLine(state().productionDocument.speechPreparation,lineId,state().productionDocument.cues.find(c=>c.id===lineId)?.dialogue?.characterId));
  const reply=await runProductionTask("speechSynthesize",{
    ...source,projectId,provider,interactive:true,...(seed!==undefined?{seed}:{}),language:output.name,text:words,voiceId:ref.id,rate:1,referenceId:ref.id,referenceHash:ref.sha256,
    ...(provider==="qwen3-local"?{}:{modelRevision:limits.revision}),...(ref.transcript?{transcriptRevision:ref.transcript.revision}:{}),...(script?{script}:{})
  });
  const result=parseSpeechResult(reply.job);
  if(seed!==undefined&&result.seed!==seed)throw Error("The engine did not confirm the requested seed.");
  if(result.language!==output.name || result.provider!==provider || result.projectId!==projectId || result.text!==words ||
      result.clone?.id!==ref.id || result.clone.sha256!==ref.sha256 || JSON.stringify(result.clone.transcript)!==JSON.stringify(ref.transcript) ||
      ("cue" in source ? result.cue.id!==source.cue.id || !!result.narration : result.narration?.paragraphId!==source.narration.paragraphId))
    throw Error("The cloning result belongs to a different request/reference or transcript revision.");
  if(JSON.stringify(result.script)!==JSON.stringify(script))throw Error("The cloning engine returned different pronunciation controls.");
  if(epoch!==getProjectEpoch()||projectId!==state().projectPersistentId)throw Error("Speech was retained in the original project's local history. Reopen that project to use it.");
  return result;
}

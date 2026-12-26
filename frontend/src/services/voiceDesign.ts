import {cloneLanguage,type CloneLanguageTag} from "../utils/cloneLanguages";
import {useDAWStore} from "../store/useDAWStore";
import {getProjectActivation} from "../utils/projectLifetime";
import {emptyDialogue, parseLineDirection} from "../utils/dialogue";
import type {LyricCue, VocalSource} from "../utils/productionDocument";
import {editProductionDocument} from "./productionWorkflows";
import {productionLibrary,runProductionTask} from "./productionJobs";
import {parseCloneReference,type CloneReference} from "../utils/speechSynthesis";
export interface VoiceDesignSample {version:1;id:string;label:string;descriptionHash:string;sha256:string;duration:number;sampleRate:24000;createdAt:number;modelRevision:"5ecdb67327fd37bb2e042aab12ff7391903235d3";policy:"qwen-design-seed42-max250-v1";seed:42;endOfSpeech:true;filePath:string;language?:CloneLanguageTag;scriptHash?:string;}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function parseVoiceDesignSample(raw:unknown):VoiceDesignSample {
 if(!object(raw)||raw.version!==1||typeof raw.id!=="string"||!/^([a-f0-9]{32})$/.test(raw.id)||typeof raw.label!=="string"||!raw.label.trim()||raw.label.length>200||typeof raw.descriptionHash!=="string"||!/^([a-f0-9]{64})$/.test(raw.descriptionHash)||typeof raw.sha256!=="string"||!/^([a-f0-9]{64})$/.test(raw.sha256)||typeof raw.duration!=="number"||!Number.isFinite(raw.duration)||raw.duration<=0||raw.duration>=20||raw.sampleRate!==24000||typeof raw.createdAt!=="number"||!Number.isFinite(raw.createdAt)||raw.modelRevision!=="5ecdb67327fd37bb2e042aab12ff7391903235d3"||raw.policy!=="qwen-design-seed42-max250-v1"||raw.seed!==42||raw.endOfSpeech!==true||typeof raw.filePath!=="string"||!raw.filePath||raw.filePath.length>32768)throw Error("Invalid original voice design sample.");
 const language=cloneLanguage(raw.language);
 const hasScript=raw.language!==undefined || raw.scriptHash!==undefined;
 if(hasScript && (!language || typeof raw.scriptHash!=="string" || !/^[a-f0-9]{64}$/.test(raw.scriptHash)))throw Error("Invalid original voice script or language identity.");
 return {...(hasScript?{language:language!.tag,scriptHash:raw.scriptHash as string}:{}),version:1,id:raw.id,label:raw.label,descriptionHash:raw.descriptionHash,sha256:raw.sha256,duration:raw.duration,sampleRate:24000,createdAt:raw.createdAt,modelRevision:raw.modelRevision,policy:raw.policy,seed:42,endOfSpeech:true,filePath:raw.filePath};
}
export async function voiceDesignStatus(){const r=await productionLibrary("speechDesignStatus",{});if(typeof r.available!=="boolean"||typeof r.runtimeReady!=="boolean"||typeof r.ready!=="boolean"||r.downloadBytes!==4520159099||typeof r.presentBytes!=="number"||!Number.isFinite(r.presentBytes)||r.presentBytes<0||r.presentBytes>r.downloadBytes)throw Error("Invalid voice design setup status.");return {available:r.available,runtimeReady:r.runtimeReady,ready:r.ready,downloadBytes:r.downloadBytes,presentBytes:r.presentBytes};}
export async function setupVoiceDesign(){await runProductionTask("speechDesignSetup",{confirmed:true});return voiceDesignStatus();}
export async function listVoiceDesigns(){const r=await productionLibrary("speechDesignList",{});if(!Array.isArray(r.samples)||r.samples.length>16)throw Error("Invalid original voice sample catalogue.");return r.samples.map(parseVoiceDesignSample);}
export async function voiceDesignIssues(){const r=await productionLibrary("speechDesignList",{});if(!Array.isArray(r.issues)||r.issues.length>16)throw Error("Invalid voice design storage status.");return r.issues.map(i=>{if(!object(i)||typeof i.id!=="string"||!/^([a-f0-9]{32})$/.test(i.id)||typeof i.error!=="string"||i.error.length>1000)throw Error("Invalid voice design sample issue.");return {id:i.id,error:i.error};});}
export async function loadVoiceDesign(designId:string){const r=await productionLibrary("speechDesignReadDescription",{designId}),sample=parseVoiceDesignSample(r.sample);if(sample.id!==designId||typeof r.description!=="string"||!r.description.trim()||r.description.length>600||typeof r.text!=="string"||!r.text.trim()||r.text.length>160)throw Error("The saved voice design changed.");return {sample,description:r.description,text:r.text};}
async function textHash(value:string) {
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
export async function generateVoiceDesign(description:string,text:string,label:string,tag:CloneLanguageTag="en"){
 const language=cloneLanguage(tag);if(!language)throw Error("Choose a supported original voice language.");
 const normalized=description.replace(/\r\n?/g,"\n").trim(),words=text.trim(),name=label.trim();if(!normalized||normalized.length>600||!words||words.length>160||!name||name.length>200)throw Error("Enter a voice name, description and short sample script.");
 const result=await runProductionTask("speechVoiceDesign",{description:normalized,text:words,label:name,language:language.name});const sample=parseVoiceDesignSample(result.sample);
 const [directionHash,scriptHash]=await Promise.all([textHash(normalized),textHash(words)]);
 if(sample.descriptionHash!==directionHash || sample.label!==name || sample.language!==tag || sample.scriptHash!==scriptHash)
   throw Error("The original voice sample belongs to different design controls.");
 return sample;
}
export async function saveDesignedReference(sample:VoiceDesignSample,input:{label:string;scope:string;start:number;duration:number;confirmed:boolean}){
 if(!input.confirmed||!input.label.trim()||!input.scope.trim()||!Number.isFinite(input.start)||input.start<0||!Number.isFinite(input.duration)||input.duration<3||input.duration>15||input.start+input.duration>sample.duration+1/24000)throw Error("Review an original-voice sample and select 3–15 seconds within it.");
 const reply=await productionLibrary("speechDesignReference",{designId:sample.id,sampleSha256:sample.sha256,...input}),reference=parseCloneReference(reply.reference);if(reference.rights!=="designed"||reference.origin?.designId!==sample.id||reference.origin.sampleSha256!==sample.sha256||reference.origin.descriptionHash!==sample.descriptionHash || sample.scriptHash && (reference.origin.scriptHash!==sample.scriptHash || reference.origin.sampleLanguage!==cloneLanguage(sample.language)?.name))throw Error("The designed reference does not match the reviewed sample.");return reference;
}
export async function deleteVoiceDesign(designId:string){await productionLibrary("speechDesignDelete",{designId});}
export async function loadReferenceDesign(reference:CloneReference){
 if(!reference.origin)throw Error("This reference has no original voice design.");const r=await productionLibrary("speechDesignReferenceDescription",{referenceId:reference.id,referenceHash:reference.sha256});
 if(r.referenceId!==reference.id||r.descriptionHash!==reference.origin.descriptionHash||typeof r.description!=="string"||!r.description.trim()||r.description.length>600)throw Error("The protected voice design changed.");
 const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(r.description)));if(Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("")!==reference.origin.descriptionHash)throw Error("The protected voice description fingerprint changed.");return r.description;
}

export function directedCueLanguage(cue:LyricCue|null|undefined) {
 const tag=(cue?.dialogue?.language??"und").toLowerCase().split("-")[0];
 return cloneLanguage(tag==="und"?"en":tag);
}
export function canDirectVoiceCue(cue:LyricCue|null|undefined) {
 return !!cue && cue.kind==="speech" && !!cue.text.trim() && cue.text.trim().length<=160
   && !!directedCueLanguage(cue);
}

export async function retainDesignedCue(cueId:string,sample:VoiceDesignSample,direction?:string) {
 const s=useDAWStore.getState(), before=s.productionDocument, activation=getProjectActivation();
 const cue=before.cues.find(c=>c.id===cueId);
 if(!cue || !canDirectVoiceCue(cue) || s.cueDrafts.has(cueId)) throw Error("Save a short speech cue in a supported language before retaining its performance.");
 const directionEdit = direction === undefined ? {} : { direction: parseLineDirection(direction) };
 const language=directedCueLanguage(cue)!;
 if ((sample.language??"en")!==language.tag || sample.scriptHash && sample.scriptHash!==await textHash(cue.text.trim()))
   throw Error("The reviewed sample language or script differs from this saved cue.");
 const assertCurrent = () => {
   const live = useDAWStore.getState();
   if (getProjectActivation() !== activation || live.productionDocument !== before || live.cueDrafts.has(cueId))
     throw Error("The cue changed while retaining the performance.");
 };
 assertCurrent();
 const d=cue.dialogue??emptyDialogue();
 const existing=before.voices.find(v=>v.design?.origin.designId===sample.id && v.design.cueId===cueId);
 if(existing && d.takes.some(t=>t.voiceId===existing.id)) throw Error("This performance is already a take on the cue.");
 if(d.takes.length>=32 || !existing && before.voices.length>=2048) throw Error("The cue or project source library is full.");
 const r=await productionLibrary("speechDesignRetainCue",{projectId:s.projectPersistentId,designId:sample.id,language:language.name,
   sampleSha256:sample.sha256,descriptionHash:sample.descriptionHash,text:cue.text.trim()});
 const received=parseVoiceDesignSample(r.sample);
 assertCurrent();
 if(received.id!==sample.id || received.sha256!==sample.sha256 || received.descriptionHash!==sample.descriptionHash || (received.language??"en")!==language.tag || sample.scriptHash!==received.scriptHash
   || typeof r.filePath!=="string" || !r.filePath || r.filePath===sample.filePath || r.filePath.length>32768)
   throw Error("The retained audio does not match the selected original voice performance.");
 const voice:VocalSource=existing??{id:crypto.randomUUID(),name:sample.label,filePath:r.filePath,rights:"synthetic",
   evidence:"Original "+language.name+" speech generated locally with Qwen3-TTS VoiceDesign.",design:{
     origin:{version:1,provider:"qwen3-voice-design",modelRevision:sample.modelRevision,descriptionHash:sample.descriptionHash,
       sampleSha256:sample.sha256,designId:sample.id,seed:42,...(sample.scriptHash?{sampleLanguage:language.name,scriptHash:sample.scriptHash}:{})},cueId,text:cue.text.trim(),start:cue.start,end:cue.end,duration:sample.duration,language:language.tag}};
 const take={id:crypto.randomUUID(),voiceId:voice.id,label:voice.name,duration:sample.duration,offset:0};
 editProductionDocument({...before,voices:existing?before.voices:[...before.voices,voice],cues:before.cues.map(c=>c.id===cueId?
   {...c,dialogue:{...d,...directionEdit,takes:[...d.takes,take],status:d.accepted?d.status:"recorded"}}:c)},"Retain original voice performance");
 return take.id;
}

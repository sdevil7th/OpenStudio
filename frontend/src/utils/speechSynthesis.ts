import { cloneEngines, cloneLanguageTag, engineLanguageTag, isCloneEngine, needsReferenceWords, type CloneEngine } from "./cloneLanguages";
import { parseWordOnsets, type SpeechWordOnset } from "./speechWordTiming";
import {parseSpeechScript,type SpeechScript} from "./speechPreparation";
export interface SpeechCue { id:string; start:number; end:number; text:string; voiceId:string; kind:"speech"; assignment?:{characterId:string;language:string}; }
export interface ReferenceTranscript { version:1; revision:number; language:"en"|"hi"|"bn"; sha256:string; }
export interface DesignedVoiceOrigin {version:1;provider:"qwen3-voice-design";modelRevision:"5ecdb67327fd37bb2e042aab12ff7391903235d3";descriptionHash:string;sampleSha256:string;designId:string;seed:42;sampleLanguage?:string;scriptHash?:string;}
export interface CloneReference { id:string; sha256:string; label:string; rights:"self"|"permission"|"designed"; scope:string; evidence:string; createdAt:number; start:number; duration:number; sampleRate:number; transcript?:ReferenceTranscript; origin?:DesignedVoiceOrigin; }
export interface SpeechTimingFit {version:1;algorithm:"signalsmith-stretch-v1";sourceRequestId:string;sourceSha256:string;sourceDuration:number;targetDuration:number;ratio:number;}
export interface SpeechProvenance {
  version:1; provider:"windows-local"|CloneEngine; requestId:string; voiceId:string; voiceName:string; language:string;
  text:string; rate:number; cue:SpeechCue; createdAt:number; duration:number; sampleRate:number; sha256:string;
  repair?: {sourceRequestId:string;sourceSha256:string;replacementId:string;replacementSha256:string;firstSample:number;lastSample:number;insertedSamples:number};
  seed?:number; gainDb?:number; peak4x?:number;
  narration?: {paragraphId:string};
  clone?:CloneReference; modelRevision?:string; pitch?:number; fit?:SpeechTimingFit;
  script?:SpeechScript;
  wordOnsets?:SpeechWordOnset[];
  completed?:true; endOfSpeech?:true; generationPolicy?:"indicf5-reference-text-v1"|"indicf5-reference-text-hi-v2"|"banglabox-reference-audio-v1"|"banglabox-reference-audio-v2"|`qwen-${"default"|"reference-text"}-seed${42|43}-max250-v1`;
}
export interface SpeechResult extends SpeechProvenance { projectId:string; filePath:string; state:"done"|"recovered"; }
export interface SpeechVoice { id:string; name:string; language:string; isDefault:boolean; gender?:"female"|"male"; }
export interface SpeechHistoryEntry { provider?:SpeechProvenance["provider"]; language?:string; requestId:string; state:"running"|"done"|"recovered"|"error"|"cancelled"|"interrupted"; text:string; voiceName:string; error:string; createdAt:number; }
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown,max:number,empty=false):v is string=>typeof v==="string"&&(empty||!!v.trim())&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const number=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const identity=(v:unknown):v is string=>typeof v==="string"&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(v);
export function parseDesignedVoiceOrigin(raw:unknown):DesignedVoiceOrigin {
 if(!object(raw)||raw.version!==1||raw.provider!=="qwen3-voice-design"||raw.modelRevision!=="5ecdb67327fd37bb2e042aab12ff7391903235d3"||raw.seed!==42||typeof raw.descriptionHash!=="string"||!/^([a-f0-9]{64})$/.test(raw.descriptionHash)||typeof raw.sampleSha256!=="string"||!/^([a-f0-9]{64})$/.test(raw.sampleSha256)||typeof raw.designId!=="string"||!/^([a-f0-9]{32})$/.test(raw.designId))throw Error("Invalid original voice design origin.");
 const hasScript = raw.sampleLanguage !== undefined || raw.scriptHash !== undefined;
 if (hasScript && (!cloneLanguageTag(raw.sampleLanguage) || typeof raw.scriptHash !== "string" || !/^[a-f0-9]{64}$/.test(raw.scriptHash)))
   throw Error("Invalid original voice script or language identity.");
 return {version:1,provider:raw.provider,modelRevision:raw.modelRevision,descriptionHash:raw.descriptionHash,sampleSha256:raw.sampleSha256,designId:raw.designId,seed:42,
   ...(hasScript ? {sampleLanguage:raw.sampleLanguage as string,scriptHash:raw.scriptHash as string} : {})};
}
export function parseCloneReference(value:unknown):CloneReference {
  if(!object(value)||typeof value.id!=="string"||!(/^[a-f0-9]{32}$/).test(value.id)||typeof value.sha256!=="string"||!(/^[a-f0-9]{64}$/).test(value.sha256)||!text(value.label,200)||!text(value.scope,1000)||!text(value.evidence,1000)
    ||(value.rights!=="self"&&value.rights!=="permission"&&value.rights!=="designed")||!number(value.createdAt,0,Number.MAX_SAFE_INTEGER)||!number(value.start,0,86400)||!number(value.duration,3,15)||!number(value.sampleRate,8000,48000))throw new Error("Invalid protected voice reference/permission record.");
  const origin=value.rights==="designed"?parseDesignedVoiceOrigin(value.origin):undefined;
  if(value.rights!=="designed"&&value.origin!==undefined)throw Error("Unexpected designed-voice origin.");
  let transcript:ReferenceTranscript|undefined;
  if(value.transcript!==undefined){const t=value.transcript;
    if(!object(t)||t.version!==1||!number(t.revision,1,1e9)||!Number.isInteger(t.revision)||(t.language!=="en"&&t.language!=="hi"&&t.language!=="bn")||typeof t.sha256!=="string"||t.sha256!==""&&!/^[a-f0-9]{64}$/.test(t.sha256))throw new Error("Invalid protected transcript identity.");
    transcript={version:1,revision:t.revision,language:t.language,sha256:t.sha256};
  }
  return{id:value.id,sha256:value.sha256,label:value.label,scope:value.scope,evidence:value.evidence,rights:value.rights,createdAt:value.createdAt,start:value.start,duration:value.duration,sampleRate:value.sampleRate,...(transcript?{transcript}:{}),...(origin?{origin}:{})};
}
export function parseSpeechProvenance(value:unknown):SpeechProvenance {
  if(!object(value)||value.version!==1||(value.provider!=="windows-local"&&!isCloneEngine(value.provider))||!identity(value.requestId)||!text(value.voiceId,2048)||!text(value.voiceName,200)||!text(value.language,100)
    ||!text(value.text,1000)||!number(value.rate,.75,1.5)||!number(value.createdAt,0,Number.MAX_SAFE_INTEGER)||!number(value.duration,.000001,60)||!number(value.sampleRate,8000,48000)
    ||typeof value.sha256!=="string"||!/^([a-f0-9]{64})$/.test(value.sha256))throw new Error("Invalid speech synthesis provenance.");
  const edit=value.repair;
  if(edit!==undefined && (!object(edit)||!value.narration||value.seed!==undefined||value.script!==undefined||
    !identity(edit.sourceRequestId)||!identity(edit.replacementId)||edit.sourceRequestId===edit.replacementId||
    edit.sourceRequestId===value.requestId||edit.replacementId===value.requestId||
    ![edit.sourceSha256,edit.replacementSha256].every(v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v))||
    ![edit.firstSample,edit.lastSample,edit.insertedSamples].every(v=>Number.isInteger(v)&&number(v,0,48000*60))||
    Number(edit.firstSample)>=Number(edit.lastSample)||Number(edit.insertedSamples)<=0||
    Number(edit.firstSample)+Number(edit.insertedSamples)>Math.round(value.duration*value.sampleRate)))
    throw Error("Invalid sentence replacement history.");
  const variation=value.seed!==undefined;
  if(variation&&(!Number.isInteger(value.seed)||!number(value.seed,0,2147483647)||value.provider==="qwen3-local"||value.provider==="windows-local"))throw Error("Invalid variation seed.");
  if(value.gainDb!==undefined&&!number(value.gainDb,-180,0)||value.peak4x!==undefined&&!number(value.peak4x,0,1))throw Error("Invalid speech peak data.");
  const narration=value.narration;
  if(narration!==undefined && (!object(narration)||!identity(narration.paragraphId)||value.fit!==undefined))throw Error("Invalid standalone narration origin.");
  // Shared source inspectors use the measured audio extent for paragraph readings.
  const c=narration?{id:narration.paragraphId,start:0,end:value.duration,text:value.text,voiceId:"",kind:"speech",assignment:undefined}:value.cue;
  if(!object(c)||!text(c.id,128)||!text(c.text,1000)||c.text.trim()!==value.text||!text(c.voiceId,128,true)||c.kind!=="speech"||!number(c.start,0,86400)||!number(c.end,0,86400)||c.end<=c.start)throw new Error("Invalid captured speech cue.");
  const assignment=c.assignment;
  if(assignment!==undefined&&(!object(assignment)||!text(assignment.characterId,128,true)||!text(assignment.language,40)))throw new Error("Invalid captured dialogue assignment.");
  if(value.pitch!==undefined&&(!number(value.pitch,.8,1.2)||value.provider!=="windows-local"&&value.pitch!==1))throw new Error("Unsupported speech pitch control.");
  let fit:SpeechTimingFit|undefined;
  if(value.fit!==undefined){const f=value.fit;
    if(!object(f)||f.version!==1||f.algorithm!=="signalsmith-stretch-v1"||!identity(f.sourceRequestId)||f.sourceRequestId===value.requestId||typeof f.sourceSha256!=="string"||!(/^[a-f0-9]{64}$/).test(f.sourceSha256)
      ||!number(f.sourceDuration,.000001,30)||!number(f.targetDuration,.5,30)||!number(f.ratio,.8-1e-6,1.25+1e-6)||Math.abs(f.ratio-f.targetDuration/f.sourceDuration)>1e-8
      ||Math.abs(value.duration-f.targetDuration)>1/value.sampleRate+1e-8||f.targetDuration>c.end-c.start+1e-8)throw new Error("Invalid speech timing-fit provenance.");
    fit={version:1,algorithm:"signalsmith-stretch-v1",sourceRequestId:f.sourceRequestId,sourceSha256:f.sourceSha256,sourceDuration:f.sourceDuration,targetDuration:f.targetDuration,ratio:f.ratio};
  }
  const clone=isCloneEngine(value.provider)?parseCloneReference(value.clone):undefined;
  const script=value.script===undefined?undefined:parseSpeechScript(value.script,value.text,value.provider);
  if(value.wordOnsets!==undefined&&(value.provider!=="windows-local"||fit))throw Error("Word timings require the original stock speech recording.");
  const words=value.wordOnsets===undefined?undefined:parseWordOnsets(value.wordOnsets,value.duration);
  if((script?.phoneme || script?.wordCues) && value.language.toLowerCase()!=="en-us") throw Error("These word controls require an English (United States) voice.");
  if(clone&&assignment&&assignment.language!=="und"&&(assignment.language as string).toLowerCase().split("-")[0]!==(isCloneEngine(value.provider) ? engineLanguageTag(value.provider,value.language) : undefined))throw new Error("Cloning output does not match the captured dialogue language.");
  let completion: Pick<SpeechProvenance, "modelRevision"|"endOfSpeech"|"completed"|"generationPolicy"> = {};
  if (isCloneEngine(value.provider) && clone) {
    const engine = cloneEngines[value.provider];
    if (value.modelRevision !== engine.revision || value.voiceId !== clone.id || value.voiceName !== clone.label ||
        !engineLanguageTag(value.provider, value.language) || value.rate !== 1 || value.text.length > engine.maxChars || value.sampleRate !== 24000 ||
        needsReferenceWords(value.provider, clone)) throw Error("Unsupported cloning model, reference or output bounds.");
    if (value.provider === "qwen3-local") {
      const mode = clone.transcript?.language === "en" && clone.transcript.sha256 ? "reference-text" : "default";
      const policies = [`qwen-${mode}-seed42-max250-v1`, `qwen-${mode}-seed43-max250-v1`] as const;
      const policy = policies.find(candidate => value.generationPolicy === candidate);
      if (value.endOfSpeech !== true || value.duration >= 20 || !policy)
        throw Error("Incomplete Qwen speech or unsupported generation policy.");
      completion = {modelRevision:engine.revision, endOfSpeech:true, generationPolicy:policy};
    } else {
      const baseline = value.provider === "indicf5-local" ? "indicf5-reference-text-v1" : "banglabox-reference-audio-v1";
      const hindiTiming = value.provider === "indicf5-local" && value.language === "Hindi"
        && clone.transcript?.language === "en" && !!clone.transcript.sha256
        && value.generationPolicy === "indicf5-reference-text-hi-v2";
      const banglaBoundaries = value.provider === "banglabox-local" && value.language === "Bengali"
        && value.generationPolicy === "banglabox-reference-audio-v2";
      if (value.completed !== true || (value.generationPolicy !== baseline && !hindiTiming && !banglaBoundaries))
        throw Error("Incomplete Indic speech or unsupported generation policy.");
      completion = {modelRevision:engine.revision, completed:true, generationPolicy:banglaBoundaries
        ? "banglabox-reference-audio-v2" : hindiTiming ? "indicf5-reference-text-hi-v2" : baseline};
    }
  }
  return {version:1,provider:value.provider,requestId:value.requestId,voiceId:value.voiceId,voiceName:value.voiceName,language:value.language,text:value.text,rate:value.rate,createdAt:value.createdAt,duration:value.duration,sampleRate:value.sampleRate,sha256:value.sha256,...(script?{script}:{}),...(value.pitch===undefined?{}:{pitch:value.pitch as number}),...(fit?{fit}:{}),...(clone?{clone,...completion}:{}),
    ...(edit?{repair:edit as SpeechProvenance["repair"]}:{}),...(variation?{seed:value.seed as number}:{}),...(typeof value.gainDb==="number"?{gainDb:value.gainDb}:{}),...(typeof value.peak4x==="number"?{peak4x:value.peak4x}:{}),
    ...(narration?{narration:{paragraphId:String(narration.paragraphId)}}:{}),...(words?{wordOnsets:words}:{}),cue:{id:c.id,start:c.start,end:c.end,text:c.text,voiceId:c.voiceId,kind:"speech",...(assignment?{assignment:assignment as {characterId:string;language:string}}:{})}};
}
export function parseSpeechResult(value:unknown):SpeechResult {
  const provenance=parseSpeechProvenance(value);
  if(!object(value)||!identity(value.projectId)||!text(value.filePath,32768)||(value.state!=="done"&&value.state!=="recovered"))throw new Error("The speech request has no completed source.");
  return {...provenance,projectId:value.projectId,filePath:value.filePath,state:value.state};
}
export function parseSpeechVoices(value:unknown):{available:boolean;reason:string;voices:SpeechVoice[];canSetup?:boolean;installPath?:string} {
  if(!object(value)||!Array.isArray(value.voices)||value.voices.length>128||typeof value.available!=="boolean"||!text(value.reason,2000,true))throw new Error("Invalid installed speech voices.");
  const ids=new Set<string>();const voices=value.voices.map(v=>{
    if(!object(v)||!text(v.id,2048)||ids.has(v.id)||!text(v.name,200)||!text(v.language,100)||typeof v.isDefault!=="boolean")throw new Error("Invalid installed speech voice.");
    if(v.gender!==undefined&&v.gender!=="female"&&v.gender!=="male")throw Error("Invalid installed voice attributes.");
    ids.add(v.id);return{id:v.id,name:v.name,language:v.language,isDefault:v.isDefault,...(v.gender===undefined?{}:{gender:v.gender as "female"|"male"})};
  });
  if(value.available!==!!voices.length)throw new Error("Inconsistent speech availability.");return {available:value.available,reason:value.reason,voices,
    ...(value.canSetup===true?{canSetup:true}:{}),...(text(value.installPath,32768)?{installPath:value.installPath}:{})};
}
export function parseSpeechHistory(value:unknown):SpeechHistoryEntry[] {
  if(!Array.isArray(value)||value.length>64)throw new Error("Invalid speech history.");const ids=new Set<string>();
  return value.map((v):SpeechHistoryEntry=>{
    if(!object(v)||!identity(v.requestId)||ids.has(v.requestId)||!text(v.text,1000)||!text(v.voiceName,200,true)||!text(v.error,8000,true)||!number(v.createdAt,0,Number.MAX_SAFE_INTEGER)
      ||!["running","done","recovered","error","cancelled","interrupted"].includes(String(v.state)))throw new Error("Invalid speech history entry.");
    ids.add(v.requestId);return{...(v.provider==="windows-local"||isCloneEngine(v.provider)?{provider:v.provider}:{}),...(text(v.language,100)?{language:v.language}:{}),requestId:v.requestId,text:v.text,voiceName:v.voiceName,error:v.error,createdAt:v.createdAt,state:v.state as SpeechHistoryEntry["state"]};
  }).sort((a,b)=>b.createdAt-a.createdAt);
}

import {forSpeechLine} from "../utils/speechPreparation";
import {WorkflowHelp} from "./WorkflowHelp";
import {useEffect,useRef,useState} from "react";
import {useShallow} from "zustand/shallow";
import {useDAWStore} from "../store/useDAWStore";
import {prepareSpeech} from "../utils/speechPreparation";
import type {LyricCue} from "../utils/productionDocument";
import type {CloneReference,SpeechResult} from "../utils/speechSynthesis";
import {cloningStatus,loadCloningPanel,deleteCloningReference,generateClonedSpeech,type CloningStatus,type VoiceReferenceIssue,type VoiceDeletionTarget} from "../services/speechSynthesis";
import {saveCloneCharacterVoice} from "../services/characterVoice";
import {ReferenceTranscriptEditor} from "./ReferenceTranscriptEditor";
import {VoiceDesignPanel} from "./VoiceDesignPanel";
import {cloneEngines, engineLanguage, needsReferenceWords, type OutputLanguageTag, type CloneEngine} from "../utils/cloneLanguages";
import { openModelSetup, useModelSetupRevision } from "../services/aiSetup";
import {languageMatches} from "../utils/speechControls";
import {VoiceReferenceEnrollment} from "./VoiceReferenceEnrollment";
import {Button, NativeSelect} from "./ui";
import {Mic} from "lucide-react";

export type NarratorSelection={provider:"indicf5-local"|"banglabox-local";language:OutputLanguageTag;reference:CloneReference};

const narrationPreferenceKey="openstudio.narration.engine-language";
function initialVoiceSettings(narration:boolean,cueTag?:string):{provider:CloneEngine;language:OutputLanguageTag}{
  if(narration){
    try{
      const stored=JSON.parse(localStorage.getItem(narrationPreferenceKey)??"null");
      if(stored?.provider==="indicf5-local"||stored?.provider==="banglabox-local"){
        const language=engineLanguage(stored.provider,stored.language);
        if(language)return {provider:stored.provider,language:language.tag};
      }
    }catch{ /* Storage can be unavailable in a temporary profile. */ }
  }
  const provider=narration||cueTag==="hi"||cueTag==="bn"?"indicf5-local":"qwen3-local";
  return {provider,language:engineLanguage(provider,cueTag)?.tag??cloneEngines[provider].languages[0].tag};
}
export function VoiceCloningPanel({cue,saved,blocked,run,onResult,deliveryRequest,deliveryTarget,onNarrator}:{onNarrator?:(selection:NarratorSelection|null)=>void;deliveryRequest?:{provider:CloneEngine;language?:OutputLanguageTag};deliveryTarget?:(element:HTMLElement|null)=>void;cue:LyricCue|null;saved:boolean;blocked:boolean;run:(fn:()=>Promise<unknown>|unknown)=>void;onResult:(result:SpeechResult)=>Promise<void>}){
  const cueTag=cue?.dialogue?.language.toLowerCase().split("-")[0];
  const [initial]=useState(()=>initialVoiceSettings(!!onNarrator,cueTag));
  const [provider,setProvider]=useState<CloneEngine>(initial.provider);
  const [language,setLanguage]=useState<OutputLanguageTag>(initial.language);
  useEffect(()=>{
    if(onNarrator){
      try{localStorage.setItem(narrationPreferenceKey,JSON.stringify({provider,language}));}
      catch{ /* The selections still apply to this session. */ }
    }
  },[onNarrator,provider,language]);
  const model=cloneEngines[provider];
  const selectEngine=(engine:CloneEngine, requested?:OutputLanguageTag)=>{
    if(engine!==provider){setStatus(null);++statusRevision.current;}
    setProvider(engine);
    const cueLanguage=cue?.dialogue?.language.toLowerCase().split("-")[0];
    setLanguage(engineLanguage(engine,requested)?.tag??engineLanguage(engine,cueLanguage)?.tag??engineLanguage(engine,language)?.tag??cloneEngines[engine].languages[0].tag);
  };
  useEffect(()=>{if(deliveryRequest)selectEngine(deliveryRequest.provider,deliveryRequest.language);},[deliveryRequest]);
  const [showDesign,setShowDesign]=useState(false),[designMounted,setDesignMounted]=useState(false);
  const preparation=useDAWStore(useShallow(s=>s.productionDocument.speechPreparation));
  const [status,setStatus]=useState<CloningStatus|null>(null);
  const [referenceError,setReferenceError]=useState("");
  const statusRevision=useRef(0);
  const setupRevision=useModelSetupRevision();
  const previousSetup=useRef(setupRevision);
  const [references,setReferences]=useState<CloneReference[]>([]),[issues,setIssues]=useState<VoiceReferenceIssue[]>([]),[id,setId]=useState("");
  const [enrolling,setEnrolling]=useState(false),[remove,setRemove]=useState<VoiceDeletionTarget>();
  const savedSelect=useRef<HTMLSelectElement|null>(null),transcriptSummary=useRef<HTMLElement|null>(null);
  const currentProject=useDAWStore(s=>s.projectPersistentId);
  useEffect(()=>{setEnrolling(false);setRemove(undefined);},[currentProject,provider]);
  const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const refresh=async()=>{
    const ticket=++statusRevision.current;
    setRemove(undefined);
    try {
      const catalog=await loadCloningPanel(provider);
      if(!alive.current||ticket!==statusRevision.current)return;
      setStatus(catalog.status);
      setReferenceError(catalog.referenceError);
      setReferences(catalog.references);setIssues(catalog.issues);
      if(catalog.referenceError||!catalog.status.available){
        setRemove(undefined);setEnrolling(false);setId("");
        return;
      }
      setId(current=>{
        if(catalog.references.some(v=>v.id===current))return current;
        const only=catalog.references.length===1?catalog.references[0]:undefined;
        return onNarrator&&only?.rights==="self"?only.id:"";
      });
    } catch(error) {
      if(alive.current&&ticket===statusRevision.current){
        setReferences([]);setIssues([]);setRemove(undefined);
        setReferenceError("");setEnrolling(false);setId("");
        setStatus({available:false,ready:false,reason:error instanceof Error?error.message:String(error)});
      }
    }
  };
  useEffect(()=>{void refresh();return()=>{++statusRevision.current;};},[provider,currentProject]);
  useEffect(()=>{
    if(previousSetup.current===setupRevision)return;
    previousSetup.current=setupRevision;
    let active=true;
    const ticket=statusRevision.current;
    void cloningStatus(provider).then(next=>{
      if(active&&ticket===statusRevision.current)setStatus(next);
    }).catch(error=>{
      if(active&&ticket===statusRevision.current)setStatus({available:false,ready:false,reason:error instanceof Error?error.message:String(error)});
    });
    return()=>{active=false;};
  },[setupRevision,provider]);
  const reference=references.find(v=>v.id===id);
  useEffect(()=>{if(onNarrator)onNarrator(provider!=="qwen3-local"&&!enrolling&&status?.ready&&reference&&!needsReferenceWords(provider,reference)?{provider,language,reference}:null);},[onNarrator,provider,language,reference,status,enrolling]);
  let spoken="",scriptError="";try{spoken=cue?prepareSpeech(cue.text.trim(),language,provider,forSpeechLine(preparation,cue.id,cue.dialogue?.characterId))?.spokenText??cue.text.trim():"";}catch(error){scriptError=String(error);}
  return <section aria-label="Local voice cloning" className="space-y-3 rounded border border-daw-border p-3">
    {!onNarrator&&<h3 className="font-semibold">Voice reference</h3>}
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
      <NativeSelect label="Voice engine" value={provider} options={Object.entries(cloneEngines).filter(([key])=>!onNarrator||key!=="qwen3-local").map(([value,engine])=>({value,label:engine.name}))} disabled={blocked} onChange={v=>selectEngine(v as CloneEngine)} fullWidth/>
      <NativeSelect label="Output language" value={language} options={model.languages.map(l=>({value:l.tag,label:l.name}))} disabled={blocked} onChange={v=>setLanguage(v as OutputLanguageTag)} fullWidth/>
    </div>
    {!onNarrator&&provider==="qwen3-local"&&<details open={showDesign} onToggle={e=>{const open=e.currentTarget.open;setShowDesign(open);if(open)setDesignMounted(true);}}><summary className="cursor-pointer text-xs text-daw-text-secondary">Design an original voice (optional)</summary>{designMounted&&<div className="pt-3"><VoiceDesignPanel cue={cue} saved={saved} reference={reference} visible={showDesign} blocked={blocked} run={run} onReference={reference=>{setShowDesign(false);setReferences(current=>[...current.filter(r=>r.id!==reference.id),reference]);setId(reference.id);void refresh();}}/></div>}</details>}
    {cue&&spoken!==cue.text.trim()&&<p aria-label="Cloning spoken preview" className="whitespace-pre-wrap break-words text-xs">Spoken preview: {spoken}</p>}{scriptError&&<p role="alert">{scriptError}</p>}
    {cue?.dialogue&&!languageMatches(cue.dialogue.language,language)&&<p className="text-xs text-amber-300">This cue is labelled for another language. Choose a matching output language or edit the cue label explicitly.</p>}
    <p className="text-xs text-daw-text-secondary">{provider==="indicf5-local"?"IndicF5 reads Hindi and Bengali using a recording and its exact words.":provider==="banglabox-local"?"BanglaBox reads Bengali using a recording alone.":"Use a saved recording for the voice of this cue."}</p>
    {!status&&<p role="status" className="text-xs">Checking local voice setup…</p>}
    {status&&<>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p ref={status.available?undefined:deliveryTarget} tabIndex={-1} role="status" className="text-xs leading-5 break-words">{status.ready?"Local cloning ready":status.available?"Local cloning needs setup":status.reason}</p>
        <Button size="sm" variant="ghost" disabled={blocked} onClick={()=>run(refresh)}>Refresh voices</Button>
      </div>
      {status.available&&(status.ready||provider!=="qwen3-local")&&<WorkflowHelp title="Local setup">
        {status.reason}
        {provider==="qwen3-local"&&status.installPath&&<span className="block break-all">Install folder: {status.installPath}</span>}
      </WorkflowHelp>}
      {status.available&&(!status.ready||provider!=="qwen3-local")&&<Button size="sm" disabled={blocked} onClick={()=>openModelSetup(provider)}>
        {status.installed||status.ready?"Manage "+model.name+" installation":"Set up "+model.name}
      </Button>}
      {referenceError&&<p role="alert" className="text-xs text-amber-300">{referenceError} Use Refresh voices to try again.</p>}
      {status.available&&!referenceError&&<>
        {references.length>0&&<NativeSelect ref={el=>{savedSelect.current=el;deliveryTarget?.(el);}} label="Saved voice" value={id} options={[{value:"",label:"Choose a saved voice"},...references.map(v=>({value:v.id,label:v.label+" · "+Number(v.duration.toFixed(2))+" s"}))]} onChange={v=>{setId(String(v));setRemove(undefined);}} disabled={blocked||enrolling} fullWidth/>}
        <Button ref={references.length?undefined:deliveryTarget} size="sm" variant={references.length?"default":"primary"} icon={<Mic size={14} aria-hidden/>} aria-expanded={enrolling} disabled={blocked} onClick={()=>setEnrolling(!enrolling)}>{enrolling?"Cancel adding voice":"Record or import a voice"}</Button>
        {enrolling&&<VoiceReferenceEnrollment key={currentProject+":"+provider} language={language} blocked={blocked} run={run} onSaved={added=>{
          setReferences(current=>[...current.filter(v=>v.id!==added.id),added]);setId(added.id);setRemove(undefined);setEnrolling(false);
          requestAnimationFrame(()=>savedSelect.current?.focus());
        }}/>}
        {reference&&!enrolling&&<div className="space-y-2 text-xs break-words">
          <WorkflowHelp title="Cloning details">{reference.label} · {reference.rights==="self"?"Own voice":reference.rights==="designed"?"Original designed voice":"Explicit permission"} · source interval {reference.start.toFixed(3)}–{(reference.start+reference.duration).toFixed(3)} s · mono copy at {reference.sampleRate} Hz<br/>Allowed use: {reference.scope}<br/>Permission evidence: {reference.evidence}</WorkflowHelp>
          <details key={reference.id+":"+provider+":"+String(needsReferenceWords(provider,reference))} open={needsReferenceWords(provider,reference)}>
            <summary ref={transcriptSummary} className="cursor-pointer font-medium">{provider==="indicf5-local"?"Reference transcript (required)":"Reference transcript (optional)"}</summary>
            <div className="pt-2"><ReferenceTranscriptEditor key={reference.id} startBlank={needsReferenceWords(provider,reference)} reference={reference} blocked={blocked} run={run} onSaved={updated=>{
              setReferences(current=>current.map(r=>r.id===updated.id?updated:r));
              if(needsReferenceWords(provider,reference)&&!needsReferenceWords(provider,updated))requestAnimationFrame(()=>transcriptSummary.current?.focus());
            }}/></div>
          </details>
          {!onNarrator&&<Button data-speech-generate="clone" disabled={blocked||!!scriptError||!saved||cue?.kind!=="speech"||!cue.text.trim()||cue.text.trim().length>model.maxChars||needsReferenceWords(provider,reference)||!languageMatches(cue.dialogue?.language,language)||!status.ready} onClick={()=>run(async()=>{if(cue){const result=await generateClonedSpeech(cue.id,reference,language,provider);if(alive.current)await onResult(result);}})}>Generate saved cue with this reference</Button>}
          {cue?.dialogue?.characterId&&<><Button disabled={blocked||!saved||needsReferenceWords(provider,reference)||!languageMatches(cue.dialogue.language,language)} onClick={()=>run(()=>saveCloneCharacterVoice(cue.id,reference,language,false,provider))}>Save reference for character</Button><Button disabled={blocked||!saved||needsReferenceWords(provider,reference)||!languageMatches(cue.dialogue.language,language)} onClick={()=>run(()=>saveCloneCharacterVoice(cue.id,reference,language,true,provider))}>Use reference for this line only</Button><p>Replaces this character's saved voice with this exact permitted reference, the selected output language and normal controls. It does not copy reference audio into the project.</p></>}
          <details><summary className="cursor-pointer text-daw-text-secondary">Manage saved voice</summary><Button className="mt-2" disabled={blocked} onClick={()=>setRemove(reference)}>Delete owned reference</Button></details>
        </div>}
        {issues.map(issue=><div key={issue.id} className="text-xs"><p role="alert">{issue.error} ({issue.id.slice(0,8)})</p>{issue.damagedHash&&<Button disabled={blocked} onClick={()=>setRemove(issue)}>Delete unreadable reference {issue.id.slice(0,8)}</Button>}</div>)}
        {remove&&<div className="space-y-2 rounded border border-daw-border p-2 text-xs"><p>Permanently delete {"label" in remove?remove.label:"unreadable voice"} ({remove.id.slice(0,8)}) and its saved words? Original recordings and accepted speech files are preserved. You must register a new permitted reference to generate with it again.</p><Button disabled={blocked} onClick={()=>run(async()=>{await deleteCloningReference(remove,true);if(alive.current){setRemove(undefined);await refresh();}})}>Confirm reference deletion</Button><Button disabled={blocked} onClick={()=>setRemove(undefined)}>Keep reference</Button></div>}
        <WorkflowHelp title="Reference storage">OpenStudio protects the mono recording and permission record for your local user account. It keeps the reference audio outside project archives and saves no speaker embeddings. Accepted speech includes the reference hash, label and permitted use. Deleting the reference blocks new readings and keeps existing takes.</WorkflowHelp>
      </>}
    </>}
  </section>;
}

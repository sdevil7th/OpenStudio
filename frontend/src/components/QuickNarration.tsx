import { openModelSetup, useModelSetupRevision } from "../services/aiSetup";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { editProductionDocument } from "../services/productionWorkflows";
import { generateClonedNarration, generateNarration, insertNarration, inspectSpeechResult, installedSpeechVoices } from "../services/speechSynthesis";
import { getProjectActivation } from "../utils/projectLifetime";
import { MediaPreviewController } from "../services/mediaPreview";
import { nativeBridge } from "../services/NativeBridge";
import type { SpeechResult, SpeechVoice } from "../utils/speechSynthesis";
import type { NarrationParagraph } from "../utils/productionDocument";
import {VoiceCloningPanel, type NarratorSelection} from "./VoiceCloningPanel";
import {planSpeechPhrases} from "../utils/speechPreparation";
import {comparableIndicReadings} from "../utils/speechControls";
import {cloneEngines} from "../utils/cloneLanguages";
import { Button, NativeSelect, Textarea } from "./ui";
import { ChevronDown, Mic, Play } from "lucide-react";

export function QuickNarration({blocked,run}:{blocked:boolean;run:(f:()=>Promise<unknown>|unknown)=>void}){
  const {doc,projectId,tracks}=useDAWStore(useShallow(s=>({doc:s.productionDocument,projectId:s.projectPersistentId,tracks:s.tracks})));
  const [paste,setPaste]=useState(""),[voices,setVoices]=useState<SpeechVoice[]>([]),[voiceId,setVoiceId]=useState(""),[destination,setDestination]=useState("");
  const [source,setSource]=useState<"stock"|"reference">("stock");
  const setupRevision=useModelSetupRevision();
  const [expanded,setExpanded]=useState(false),[catalogRequest,setCatalogRequest]=useState(0);
  const [narrator,setNarrator]=useState<NarratorSelection|null>(null);
  const [alternatives,setAlternatives]=useState<SpeechResult[]>([]);
  const [status,setStatus]=useState("");
  const [edit,setEdit]=useState<{id:string;text:string}|null>(null);
  const player=useRef<MediaPreviewController|null>(null);
  const paragraphs=doc.narration??[];
  const paragraphLimit=source==="reference"?cloneEngines["indicf5-local"].maxChars:1000;
  const pastedParagraphs=paste.trim().split(/\n\s*\n/).filter(Boolean);
  const needsSplit=pastedParagraphs.some(line=>line.trim().length>paragraphLimit);
  const hasReading=paragraphs.some(p=>p.requestId);
  const canGenerate=source==="reference"?!!narrator:!!voiceId;
  useEffect(()=>{
    if(!expanded||source!=="stock")return;
    let active=true;
    installedSpeechVoices().then(catalog=>{
      if(!active)return;
      setVoices(catalog.voices);
      setVoiceId(old=>catalog.voices.find(v=>v.id===old)?.id??catalog.voices.find(v=>v.isDefault)?.id??catalog.voices[0]?.id??"");
      setStatus(catalog.reason);
    }).catch(error=>{if(active){setVoices([]);setVoiceId("");setStatus(String(error));}});
    return ()=>{active=false;};
  },[expanded,source,catalogRequest,setupRevision]);
  useEffect(()=>{
    setPaste("");setDestination("");setStatus("");setEdit(null);setAlternatives([]);
    const controller=new MediaPreviewController(nativeBridge,s=>setStatus(s.error||s.state));player.current=controller;
    return ()=>{controller.dispose();player.current=null;};
  },[projectId]);
  const update=(items:NarrationParagraph[],action:string)=>editProductionDocument({...doc,narration:items},action);
  async function generate(p:NarrationParagraph){
    const voice=voices.find(v=>v.id===voiceId);if(p.locked || (source==="stock"?!voice:!narrator))return;
    const activation=getProjectActivation();
    const result=source==="reference"&&narrator ? await generateClonedNarration(p.id,p.text,narrator.reference,narrator.language,narrator.provider)
      : await generateNarration(p.id,p.text,voice!.id,voice!.language);
    const current=useDAWStore.getState().productionDocument,live=current.narration?.find(v=>v.id===p.id);
    if(activation!==getProjectActivation()||!live||live.locked||live.text!==p.text||live.requestId!==p.requestId)throw Error("Paragraph changed during generation. The reading is in speech history.");
    editProductionDocument({...current,narration:current.narration!.map(v=>v===live?{...v,requestId:result.requestId,takeIds:[...new Set([...(v.takeIds??(v.requestId?[v.requestId]:[])),result.requestId])].slice(-32)}:v)},"Keep narration reading");
    if((result.provider==="indicf5-local"||result.provider==="banglabox-local")&&result.language==="Bengali"){
      setAlternatives(previous=>{
        const other=previous.find(reading=>comparableIndicReadings(reading,result));
        return other?[other,result]:[result];
      });
    }
    await player.current?.start(result.filePath);
  }
  function addParagraphs(){
      const lines=pastedParagraphs.flatMap(line=>line.trim().length>paragraphLimit
        ? planSpeechPhrases(line,0,1,paragraphLimit).map(part=>part.text) : [line.trim()])
        .map(text=>({id:crypto.randomUUID(),text,locked:false}));
      if(paragraphs.length+lines.length>512)throw Error("A project can contain up to 512 narration paragraphs.");
      update([...paragraphs,...lines],"Add narration paragraphs");setPaste("");return lines;
  }
  function chooseSource(next:"stock"|"reference"){
    if(next!==source){setSource(next);setNarrator(null);setStatus("");}
    setExpanded(true);
  }
  return <section aria-label="Quick narration" className="min-w-0 rounded-md border border-daw-border bg-daw-panel p-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm font-semibold" aria-expanded={expanded} disabled={blocked} onClick={()=>{setExpanded(!expanded);if(expanded){setNarrator(null);void player.current?.stop();}}}>
        <ChevronDown aria-hidden size={16} className={expanded?"":"-rotate-90"}/>Quick narration
      </button>
      <div role="group" aria-label="Narration voice source" className="flex flex-wrap gap-1 rounded-md border border-daw-border bg-daw-dark p-1">
        <Button size="sm" variant={expanded&&source==="stock"?"primary":"ghost"} aria-pressed={expanded&&source==="stock"} disabled={blocked} onClick={()=>chooseSource("stock")}>Installed voice</Button>
        <Button size="sm" variant={expanded&&source==="reference"?"primary":"ghost"} aria-pressed={expanded&&source==="reference"} disabled={blocked} icon={<Mic size={14} aria-hidden/>} onClick={()=>chooseSource("reference")}>My voice</Button>
      </div>
    </header>
    {expanded&&<div className="mt-3 space-y-3 border-t border-daw-border pt-3">
    {source==="reference" ? <VoiceCloningPanel cue={null} saved={false} blocked={blocked} run={run} onResult={async()=>{}} onNarrator={setNarrator}/> : <>
    <NativeSelect label="Narration voice" value={voiceId} disabled={blocked||!voices.length} options={voices.map(v=>({value:v.id,label:v.name+" ("+v.language+")"}))} onChange={v=>setVoiceId(String(v))}/>
    {!voices.length&&<>
      <Button disabled={blocked} onClick={()=>openModelSetup("stock")}>Set up stock voices</Button>
      <Button disabled={blocked} onClick={()=>setCatalogRequest(v=>v+1)}>Refresh installed voices</Button>
    </>}</>}
    <Textarea label="Narration script" value={paste} onChange={e=>setPaste(e.target.value)} placeholder="Type the words you want to hear. Separate paragraphs with a blank line." disabled={blocked} fullWidth/>
    <div className="flex flex-wrap gap-2">
      {pastedParagraphs.length===1&&!needsSplit&&<Button variant="primary" icon={<Play size={14} aria-hidden/>} disabled={blocked||!canGenerate} onClick={()=>run(async()=>{const [paragraph]=addParagraphs();await generate(paragraph);})}>Generate narration</Button>}
      <Button disabled={blocked||!paste.trim()} onClick={()=>run(addParagraphs)}>{needsSplit?"Split and add paragraphs":"Add paragraphs"}</Button>
    </div>
    {hasReading&&<NativeSelect label="Narration destination" value={destination} disabled={blocked} options={[{value:"",label:"New audio track"},...tracks.filter(t=>!t.frozen&&!t.linkedVideoOwner&&t.type==="audio").map(t=>({value:t.id,label:t.name}))]} onChange={v=>setDestination(String(v))}/>}
    {paragraphs.map((p,i)=><fieldset key={p.id} className="space-y-1 rounded bg-daw-dark p-2"><legend>Paragraph {i+1}</legend>{edit?.id===p.id?<div className="space-y-2">
      <Textarea label={"Paragraph "+(i+1)+" text"} value={edit.text} maxLength={1000} onChange={e=>setEdit({id:p.id,text:e.target.value})} fullWidth/>
      <Button disabled={blocked||p.locked||!edit.text.trim()} onClick={()=>run(()=>{
        const text=edit.text.trim();
        if(text!==p.text)update(paragraphs.map(v=>v.id===p.id?{id:p.id,text,locked:false}:v),"Edit narration paragraph");
        setEdit(null);
      })}>Save paragraph</Button><Button onClick={()=>setEdit(null)}>Cancel edit</Button>
      </div>:<><p>{p.text}</p><Button disabled={blocked||p.locked} onClick={()=>setEdit({id:p.id,text:p.text})}>Edit paragraph</Button></>}
      <label><input type="checkbox" checked={p.locked} disabled={blocked||edit?.id===p.id} onChange={e=>run(()=>update(paragraphs.map(v=>v.id===p.id?{...v,locked:e.target.checked}:v),"Lock or unlock narration paragraph"))}/> Lock reading</label>
      {source==="reference"&&p.text.length>cloneEngines["indicf5-local"].maxChars&&<Button disabled={blocked||p.locked||edit?.id===p.id} onClick={()=>run(()=>{
        const parts=planSpeechPhrases(p.text,0,1,cloneEngines["indicf5-local"].maxChars).map(part=>({id:crypto.randomUUID(),text:part.text,locked:false}));
        update(paragraphs.flatMap(item=>item===p?parts:[item]),"Split narration for voice generation");
      })}>Split into shorter paragraphs</Button>}
      <Button disabled={blocked||p.locked||(source==="stock"?!voiceId:!narrator||p.text.length>cloneEngines[narrator.provider].maxChars)||edit?.id===p.id} onClick={()=>run(()=>generate(p))}>{p.requestId?"Regenerate paragraph":"Generate and preview"}</Button>
      {p.requestId&&<><Button disabled={blocked} onClick={()=>run(async()=>{const r=await inspectSpeechResult(p.requestId!);await player.current?.start(r.filePath);})}>Preview reading</Button>
      <Button disabled={blocked} onClick={()=>run(()=>insertNarration(p.requestId!,destination))}>Insert at playhead</Button></>}
      {alternatives.length===2&&alternatives.some(r=>r.requestId===p.requestId)&&alternatives[0].narration?.paragraphId===p.id&&alternatives[0].text===p.text&&<fieldset className="space-y-1 rounded border border-daw-border p-2">
        <legend className="text-xs">Compare readings for paragraph {i+1}</legend>
        {alternatives.map((reading,index)=>{
          if(reading.provider==="windows-local")return null;
          const label=(index?"B":"A")+" · "+cloneEngines[reading.provider].name;
          return <div className="flex gap-2" key={reading.requestId}><Button disabled={blocked} onClick={()=>run(()=>player.current?.start(reading.filePath))}>Play {label}</Button>
            <Button disabled={blocked||p.locked||p.requestId===reading.requestId||edit?.id===p.id} onClick={()=>run(()=>update(paragraphs.map(item=>item===p?{...item,requestId:reading.requestId,takeIds:[...new Set([...(item.takeIds||[]),reading.requestId])].slice(-32)}:item),"Choose narration reading"))}>
              {p.requestId===reading.requestId?"Selected":"Use"} {label}</Button></div>;
        })}
      </fieldset>}
    </fieldset>)}
    {hasReading&&<Button onClick={()=>run(()=>player.current?.stop())}>Stop narration preview</Button>}<span role="status" className="text-xs">{status}</span>
    </div>}
  </section>;
}

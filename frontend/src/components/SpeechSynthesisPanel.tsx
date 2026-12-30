import {forSpeechLine} from "../utils/speechPreparation";
import {WorkflowHelp} from "./WorkflowHelp";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {useShallow} from "zustand/shallow";
import {useDAWStore} from "../store/useDAWStore";
import type {LyricCue} from "../utils/productionDocument";
import type {SpeechHistoryEntry,SpeechResult,SpeechVoice} from "../utils/speechSynthesis";
import {installedSpeechVoices,speechHistoryPage,generateSpeech,inspectSpeechResult,adoptSpeechResult,insertNarration,forgetSpeechRequest,fitSpeechResult} from "../services/speechSynthesis";
import {MediaPreviewController,emptyMediaPreview} from "../services/mediaPreview";
import {nativeBridge} from "../services/NativeBridge";
import {MediaPreviewControls} from "./MediaPreviewControls";
import {Button,Input,NativeSelect} from "./ui";
import {comparableIndicReadings,isOriginalSpeechCue,languageMatches,speechTimingPlan,speechCapabilities,stockReadingWordControls,voicesForLanguage} from "../utils/speechControls";
import {cloneEngines, engineLanguageTag, type CloneEngine, type OutputLanguageTag} from "../utils/cloneLanguages";
import {getProjectActivation} from "../utils/projectLifetime";
import {CharacterVoicePanel} from "./CharacterVoicePanel";
import {saveCloneCharacterVoice,saveStockCharacterVoice} from "../services/characterVoice";
import {VoiceCloningPanel} from "./VoiceCloningPanel";
import {prepareSpeech,suggestStockVoices,type SpeechScript,type StockWordCue} from "../utils/speechPreparation";
import { openModelSetup, useModelSetupRevision } from "../services/aiSetup";
import {StockWordControls} from "./StockWordControls";

export function SpeechSynthesisPanel({cue,saved,blocked,run,onRewrite}:{cue:LyricCue|null;saved:boolean;blocked:boolean;run:(fn:()=>Promise<unknown>|unknown)=>void;onRewrite:()=>void}){
  const projectId=useDAWStore(useShallow(s=>s.projectPersistentId));
  const [providerChoice,setProvider]=useState<"stock"|"clone">();
  const [stockCatalog,setStockCatalog]=useState<Awaited<ReturnType<typeof installedSpeechVoices>>>();
  const provider=providerChoice??(stockCatalog?.available===false?"clone":"stock");
  const preparation=useDAWStore(useShallow(s=>s.productionDocument.speechPreparation));
  const [description,setDescription]=useState(""),[emphasis,setEmphasis]=useState<SpeechScript["emphasis"]>("none"),[pauseMs,setPauseMs]=useState(0);
  const [voices,setVoices]=useState<SpeechVoice[]>([]),[reason,setReason]=useState("Load offline stock voices."),[voiceId,setVoiceId]=useState(""),[rate,setRate]=useState(1),[pitch,setPitch]=useState(1),[language,setLanguage]=useState("");
  const [nextCursor,setNextCursor]=useState(""),[onlyCue,setOnlyCue]=useState(false);
  const [jobs,setJobs]=useState<SpeechHistoryEntry[]>([]),[requestId,setRequestId]=useState(""),[result,setResult]=useState<SpeechResult|null>(null);
  const [comparison,setComparison]=useState<SpeechResult|null>(null);
  const activation = getProjectActivation();
  const playButton = useRef<HTMLButtonElement>(null);
  const generatedTakes = useRef<HTMLDetailsElement>(null);
  const stockRate = useRef<HTMLSelectElement>(null);
  const stockVoice = useRef<HTMLSelectElement>(null);
  const loadVoices = useRef<HTMLButtonElement>(null);
  const cloneDelivery = useRef<HTMLElement | null>(null);
  const [focusTarget, setFocusTarget] = useState<"preview" | "stock" | "clone" | null>(null);
  const [cloneDeliveryRequest, setCloneDeliveryRequest] = useState<{provider:CloneEngine;language?:OutputLanguageTag}>();
  const [wordControlRevision, setWordControlRevision] = useState(0);
  const [deliveryNotice, setDeliveryNotice] = useState("");
  const retainedVoiceId = useDAWStore(s => result && s.productionDocument.voices.find(v => v.speech?.requestId === result.requestId)?.id);
  const [preview,setPreview]=useState({...emptyMediaPreview});const player=useRef<MediaPreviewController|null>(null),alive=useRef(true),revision=useRef(0);
  useEffect(()=>{
    alive.current=true;setComparison(null);const controller=new MediaPreviewController(nativeBridge,setPreview);player.current=controller;
    const timer=setInterval(()=>{void controller.poll();},250);const stop=()=>{void controller.stop();};window.addEventListener("pagehide",stop);
    return()=>{alive.current=false;++revision.current;clearInterval(timer);window.removeEventListener("pagehide",stop);controller.dispose();player.current=null;};
  },[projectId]);
  const setupRevision=useModelSetupRevision();
  const refresh=async(loadVoices=false,cursor="")=>{
    const ticket=++revision.current;const page=await speechHistoryPage(cursor,onlyCue?cue?.id:"");if(!alive.current||ticket!==revision.current)return;
    setNextCursor(page.next);setJobs(previous=>cursor?[...previous,...page.jobs.filter(j=>!previous.some(v=>v.requestId===j.requestId))]:page.jobs);if(loadVoices){const catalog=await installedSpeechVoices();if(!alive.current||ticket!==revision.current)return;setStockCatalog(catalog);setVoices(catalog.voices);setReason(catalog.reason);setVoiceId(current=>current ? (catalog.voices.some(v=>v.id===current)?current:"") : deliveryNotice ? "" : catalog.voices.find(v=>v.isDefault)?.id??catalog.voices[0]?.id??"");}
  };
  useEffect(()=>{let retired=false;void refresh(true).catch(()=>{if(!retired&&alive.current)setReason("Voices could not be loaded. Use Load installed voices and history to retry.");});return()=>{retired=true;};},[projectId,onlyCue,onlyCue?cue?.id:"",setupRevision]);
  useLayoutEffect(() => {
    if (result && generatedTakes.current) generatedTakes.current.open = true;
  }, [result]);
  const inspect=async(id:string)=>{const ticket=++revision.current;const found=await inspectSpeechResult(id);if(alive.current&&ticket===revision.current){setResult(found);setRequestId(id);}return found;};
  const showGeneration = async (generated: SpeechResult) => {
    await player.current?.stop();
    const live = useDAWStore.getState();
    if (!alive.current || getProjectActivation() !== activation || live.projectPersistentId !== generated.projectId ||
        live.productionCueId !== generated.cue.id || live.cueDrafts.has(generated.cue.id)) return;
    setResult(generated);
    setRequestId(generated.requestId);
    const source = live.productionDocument.cues.find(line => line.id === generated.cue.id);
    if (isOriginalSpeechCue(generated, source)) setFocusTarget("preview");
    await refresh();
  };
  useLayoutEffect(() => {
    if (!focusTarget || blocked) return;
    setFocusTarget(null);
    if (focusTarget === "preview") {
      if (!saved || result?.projectId !== projectId || !isOriginalSpeechCue(result, cue, retainedVoiceId ?? undefined)) return;
      // Keep focus with someone who moved to a different control while the worker was running.
      const focused = document.activeElement;
      if (focused === document.body || focused?.hasAttribute("data-speech-generate") || focused === playButton.current) {
        playButton.current?.focus();
      }
    } else if (focusTarget === "stock") {
      const target = voices.some(v => v.id === result?.voiceId) ? stockRate.current
        : voices.length ? stockVoice.current : loadVoices.current;
      target?.focus();
    } else {
      cloneDelivery.current?.focus();
    }
  }, [focusTarget, blocked, result, voices, saved, cue, projectId, retainedVoiceId]);
  const [wordEdit,setWordEdit]=useState<{scope:string;cues:StockWordCue[];pending:boolean}|null>(null);
  const filteredVoices=voicesForLanguage(voices,language),chosenVoice=voices.find(v=>v.id===voiceId);
  const languageOK=!!chosenVoice&&languageMatches(cue?.dialogue?.language,chosenVoice.language);
  const selected=jobs.find(j=>j.requestId===requestId);
  const suggested=suggestStockVoices(voices,cue?.dialogue?.language??"und",description);
  let spoken="",scriptError="";
  try { spoken=cue?prepareSpeech(cue.text.trim(),chosenVoice?.language??"und","windows-local",forSpeechLine(preparation,cue.id,cue.dialogue?.characterId),emphasis,pauseMs)?.spokenText??cue.text.trim():""; }
  catch(error) { scriptError=error instanceof Error?error.message:String(error); }
  const wordScope=JSON.stringify([projectId,cue?.id,cue?.text,voiceId,spoken]);
  const activeWords=wordEdit?.scope===wordScope?wordEdit:null;
  useEffect(()=>{setWordEdit(edit=>edit?.scope===wordScope?edit:null);},[wordScope]);
  const currentCue=saved&&result?.projectId===projectId&&cue?.id===result?.cue.id?cue:null;
  const timing=result?speechTimingPlan(result,currentCue):null;
  const original = !!result && isOriginalSpeechCue(result, currentCue, retainedVoiceId ?? undefined);
  const retainedOnLine = currentCue && retainedVoiceId && (currentCue.dialogue ?
    currentCue.dialogue.takes.some(take => take.voiceId === retainedVoiceId) : currentCue.voiceId === retainedVoiceId);
  const changeDelivery = () => {
    if (!result || !currentCue || !original) return;
    if (result.provider !== "windows-local") {
      setProvider("clone");
      setCloneDeliveryRequest({provider:result.provider,language:engineLanguageTag(result.provider,result.language)});
      setFocusTarget("clone");
    } else {
      const controls = stockReadingWordControls(result, preparation);
      const installed = voices.some(v => v.id === result.voiceId);
      setProvider("stock");
      setLanguage(result.language);
      setVoiceId(installed ? result.voiceId : "");
      setRate(result.rate);
      setPitch(result.pitch ?? 1);
      setEmphasis(result.script?.emphasis ?? "none");
      setPauseMs(result.script?.pauseMs ?? 0);
      setWordEdit({
        scope:JSON.stringify([projectId,currentCue.id,currentCue.text,result.voiceId,controls.spoken]),
        cues:controls.wordCues, pending:false,
      });
      setWordControlRevision(revision => revision + 1);
      setDeliveryNotice(installed ? controls.message : "The voice used for this reading is unavailable. Choose another installed voice.");
      setFocusTarget("stock");
    }
  };
  const canCompare=!!result&&!!comparison&&comparableIndicReadings(comparison,result);
  const castComparisonReading=async(reading:SpeechResult)=>{
    if(!currentCue || !original || !reading.clone || reading.provider==="windows-local" || reading.language!=="Bengali")return;
    await saveCloneCharacterVoice(currentCue.id,reading.clone,"bn",false,reading.provider);
  };
  const playingComparison=canCompare&&preview.path===comparison?.filePath;
  const selectedPreview=result&&!playingComparison&&preview.path!==result.filePath?{...preview,path:result.filePath,state:"stopped" as const,position:0,duration:0}:preview;
  return <section aria-label="Local speech synthesis" className="space-y-3 rounded border border-daw-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">Generate speech</h3><div className="flex gap-1" aria-label="Speech source"><Button size="sm" variant={provider==="stock"?"primary":"ghost"} aria-pressed={provider==="stock"} onClick={()=>setProvider("stock")}>Installed voice</Button><Button size="sm" variant={provider==="clone"?"primary":"ghost"} aria-pressed={provider==="clone"} onClick={()=>{setProvider("clone");setWordEdit(edit=>edit?.pending?{...edit,pending:false}:edit);}}>Voice reference</Button></div></div>
    <WorkflowHelp title="Speech details">Choose an offline stock voice or generate a new reading from a permitted voice reference.</WorkflowHelp>
    <CharacterVoicePanel cue={cue} saved={saved} blocked={blocked} run={run}
      onLoadStock={({binding,voices:catalog})=>{setVoices(catalog);setReason("");setVoiceId(binding.voiceId);setLanguage(binding.language);setRate(binding.rate);setPitch(binding.pitch);setEmphasis(binding.delivery?.emphasis??"none");setPauseMs(binding.delivery?.pauseMs??0);}}
      onResult={showGeneration}/>
    {provider==="stock"&&<>
    <div className="flex flex-wrap gap-2"><Button ref={loadVoices} size="sm" disabled={blocked} onClick={()=>run(()=>refresh(true))}>Load installed voices and history</Button></div>
    {stockCatalog?.canSetup&&<Button disabled={blocked} onClick={()=>openModelSetup("stock")}>
      {stockCatalog.available?"Manage stock voices":"Set up stock voices"}
    </Button>}
    {reason&&!stockCatalog?.canSetup&&<p role="status" className="text-xs break-words">{reason}</p>}
    <details className="space-y-2 text-xs leading-5"><summary>Find a stock voice</summary><WorkflowHelp title="Speech details">Suggestions use the saved cue language, installed voice name and reported gender. Enter an installed name or male/female preference. Review the suggestion before saving it for the character.</WorkflowHelp><Input label="Stock voice preference" value={description} disabled={blocked} onChange={e=>setDescription(e.target.value)} fullWidth/><Button disabled={blocked||!suggested.length} onClick={()=>{setVoiceId(suggested[0].id);setLanguage(suggested[0].language);}}>Suggest matching stock voice</Button>{suggested[0]&&<p>Catalogue match: {suggested[0].name} / {suggested[0].language} / {suggested[0].gender??"gender not reported"}</p>}</details>
    <WorkflowHelp title="Available speech controls">{speechCapabilities["windows-local"].name} support rate, relative pitch, emphasis and line pauses. With an English (United States) voice, choose up to eight spoken words for individual IPA pronunciations and pauses. These word choices apply to the current cue. Character presets retain the voice, rate, pitch, emphasis and line pauses. VoiceDesign accepts written direction in ten languages.</WorkflowHelp>
    <div className="flex flex-wrap gap-3">
      <NativeSelect label="Speech language filter" value={language} disabled={blocked||!voices.length} options={[{value:"",label:"All installed languages"},...Array.from(new Set(voices.map(v=>v.language))).sort().map(v=>({value:v,label:v}))]} onChange={v=>{const next=String(v);setLanguage(next);setVoiceId(voicesForLanguage(voices,next)[0]?.id??"");}}/>
      <NativeSelect ref={stockVoice} label="Installed speech voice" value={voiceId} disabled={blocked||!voices.length} options={[{value:"",label:"Choose an installed voice"},...filteredVoices.map(v=>({value:v.id,label:v.name+" · "+v.language}))]} onChange={v=>setVoiceId(String(v))} fullWidth/>
    </div>
    <Button data-speech-generate="stock" variant="primary" disabled={blocked||!!scriptError||activeWords?.pending||!saved||cue?.kind!=="speech"||!voiceId||!languageOK||pitch<.8||pitch>1.2||!Number.isFinite(pitch)||!cue.text.trim()||cue.text.length>1000} onClick={()=>run(async()=>{
      if(!cue)return;const generated=await generateSpeech(cue.id,voiceId,rate,pitch,chosenVoice?.language,{emphasis,pauseMs,wordCues:activeWords?.cues});await showGeneration(generated);
    })}>Generate saved speech cue</Button>
    <div className="flex flex-wrap gap-3">
      <NativeSelect ref={stockRate} label="Speech rate" value={String(rate)} disabled={blocked} options={Array.from(new Set([.75,1,1.25,1.5,rate])).sort((a,b)=>a-b).map(value=>({value:String(value),label:value+"×"}))} onChange={value=>setRate(Number(value))}/>
      <Input label="Stock speech pitch" type="number" min={.8} max={1.2} step={.05} value={pitch} disabled={blocked} onChange={e=>setPitch(Number(e.target.value))}/>
      <NativeSelect label="Stock speech emphasis" value={emphasis} disabled={blocked} options={[{value:"none",label:"Neutral"},{value:"moderate",label:"Moderate"},{value:"strong",label:"Strong"}]} onChange={v=>setEmphasis(v as SpeechScript["emphasis"])}/>
      <Input label="Stock pause between lines (ms)" type="number" min={0} max={2000} step={50} value={pauseMs} disabled={blocked} onChange={e=>setPauseMs(Number(e.target.value))}/>
    </div>
    {deliveryNotice&&<p role="status" className="text-xs">{deliveryNotice}</p>}
    {chosenVoice?.language.toLowerCase()==="en-us" && <StockWordControls key={wordScope+":"+wordControlRevision} spoken={spoken}
      cues={activeWords?.cues??[]} disabled={blocked||!saved} onChange={(cues,pending)=>setWordEdit({scope:wordScope,cues,pending})}/>}
    {chosenVoice&&!languageOK&&<p role="alert" className="text-xs text-amber-300">The selected voice does not match this cue's language label. Choose an installed voice for that language, or explicitly edit the cue language.</p>}
    {cue?.dialogue?.characterId&&<div className="space-y-1"><Button disabled={blocked||!saved||!chosenVoice||!languageOK||!Number.isFinite(pitch)||pitch<.8||pitch>1.2} onClick={()=>run(()=>chosenVoice&&saveStockCharacterVoice(cue.id,{voiceId:chosenVoice.id,language:chosenVoice.language,rate,pitch,...(emphasis!=="none"||pauseMs?{delivery:{emphasis,pauseMs}}:{})}))}>Save stock controls for character</Button><Button disabled={blocked||!saved||!chosenVoice||!languageOK} onClick={()=>run(()=>chosenVoice&&saveStockCharacterVoice(cue.id,{voiceId:chosenVoice.id,language:chosenVoice.language,rate,pitch,delivery:{emphasis,pauseMs}},true))}>Use stock controls for this line only</Button><WorkflowHelp title="Saving a character voice">Replaces this character's saved voice with the selected stock voice and controls. Other characters and accepted takes stay unchanged.</WorkflowHelp></div>}
    <WorkflowHelp title="Speech details">{cue?`Saved cue: ${cue.text.length}/1000 characters · ${cue.start.toFixed(3)}–${cue.end.toFixed(3)} s`:`Choose and save a Speech/dialogue cue above.`} {!saved&&"Save cue changes before generating or linking a result."}</WorkflowHelp>

    <WorkflowHelp title="Speech limits">Up to 60 seconds of speech per request. Generation creates a reusable WAV and local history entry; use a completed result explicitly. Timing is measured after generation. Create a fitted alternative explicitly below when needed.</WorkflowHelp>
    {spoken!==cue?.text.trim()&&<p aria-label="Stock spoken preview" className="whitespace-pre-wrap break-words text-xs">Spoken preview: {spoken}</p>}{scriptError&&<p role="alert">{scriptError}</p>}
    </>}
    {provider==="clone"&&<VoiceCloningPanel cue={cue} saved={saved} blocked={blocked} run={run} onResult={showGeneration} deliveryRequest={cloneDeliveryRequest} deliveryTarget={element=>{cloneDelivery.current=element;}}/>}
    <details ref={generatedTakes} className="space-y-3 border-t border-daw-border pt-3"><summary className="cursor-pointer text-sm">Generated takes {jobs.length?`(${jobs.length})`:""}</summary>
    <Button size="sm" disabled={blocked} onClick={()=>run(()=>refresh())}>Refresh speech history</Button>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onlyCue} disabled={!cue||blocked} onChange={e=>setOnlyCue(e.target.checked)}/>History for this line only</label>
    {nextCursor&&<Button disabled={blocked} onClick={()=>run(()=>refresh(false,nextCursor))}>Load more readings</Button>}
    <NativeSelect label="Speech request history" value={requestId} options={[{value:"",label:"Choose a retained request"},...jobs.map(j=>({value:j.requestId,label:`${j.state} · ${j.voiceName||"Voice"}${j.provider&&j.provider!=="windows-local"?" ("+cloneEngines[j.provider].name+(j.language?", "+j.language:"")+")":""} · ${j.text.slice(0,64)}`}))]} disabled={blocked} onChange={v=>{setRequestId(String(v));setResult(null);void player.current?.stop();}} fullWidth/>
    {selected?.error&&<p role="alert" className="text-xs break-words">{selected.error}</p>}
    <div className="flex flex-wrap gap-2"><Button disabled={blocked||!requestId} onClick={()=>run(()=>inspect(requestId))}>Inspect completed speech result</Button><Button disabled={blocked||!requestId} onClick={()=>run(async()=>{await forgetSpeechRequest(requestId);if(alive.current){if(comparison?.requestId===requestId)setComparison(null);setRequestId("");setResult(null);await player.current?.stop();await refresh();}})}>Hide from speech history</Button></div>
    <WorkflowHelp title="History and recovery">History includes stock and cloned speech. Hiding an entry keeps its audio and request details on this computer for saved projects and Undo. Inspect interrupted requests to recover completed audio or generate a new reading.</WorkflowHelp>
    {result&&<div className="space-y-3 rounded bg-daw-dark p-3">
      <p className="text-xs break-words">{result.fit && <strong>Fitted take · </strong>}{result.voiceName} · {result.language} · {result.rate}× generation rate · pitch {result.pitch??1} · {result.duration.toFixed(3)} s · {result.sampleRate} Hz<br/>{result.text}</p>
      {result.clone&&<p className="text-xs break-words">Synthetic voice · {result.provider!=="windows-local"&&cloneEngines[result.provider].name} · reference {result.clone.label} · allowed use: {result.clone.scope}. Reference audio is not part of the project.</p>}
      {result.script&&<p className="whitespace-pre-wrap break-words text-xs">Retained spoken text: {result.script.spokenText}<br/>Emphasis: {result.script.emphasis} / line pause: {result.script.pauseMs} ms{result.script.phoneme && <> · {result.script.phoneme.word} /{result.script.phoneme.ipa}/</>}</p>}
      {result.script?.wordCues && <ul aria-label="Retained word controls" className="break-words text-xs">
        {result.script.wordCues.map(c=><li key={c.word+"-"+c.occurrence}>{c.word} · occurrence {c.occurrence}{c.ipa && " · /"+c.ipa+"/"}{c.pauseAfterMs && " · "+c.pauseAfterMs+" ms pause"}</li>)}
      </ul>}
      {currentCue && !original && <p role="status" className="text-xs">{retainedOnLine ? "This reading is retained on the cue." : "This reading belongs to an earlier cue revision. Generate the updated line to attach a new take."}</p>}
      {original&&currentCue&&result.duration>currentCue.end-currentCue.start&&<p className="text-xs text-amber-300">This reading runs past the saved cue end. Fit the reading or extend the cue before placing the full phrase.</p>}
      {timing&&currentCue&&<section aria-label="Speech timing fit" className="space-y-2 rounded border border-daw-border p-3">
        <p className="text-xs" role="status">{result.fit?"Fit to cue":"Natural timing"}: {result.duration.toFixed(3)} s · Saved cue: {timing.target.toFixed(3)} s · {timing.delta>0?`${timing.delta.toFixed(3)} s over`:`${(-timing.delta).toFixed(3)} s spare`}</p>
        {result.fit&&<WorkflowHelp title="Speech details">Fitted alternative · original {result.fit.sourceDuration.toFixed(3)} s · {(100*result.fit.ratio).toFixed(1)}% duration. Generation rate/pitch above describe its original synthesis.</WorkflowHelp>}
        <WorkflowHelp title="Speech details">Fit changes the whole phrase's duration while requesting unchanged pitch. It preserves the original and creates a new history result. Pauses scale too; this is not word alignment or lip sync. Audition for artifacts before accepting.</WorkflowHelp>
        <Button data-speech-generate disabled={blocked||!saved||!timing.canFit} onClick={()=>run(async()=>{const generated=await fitSpeechResult(result.requestId);await showGeneration(generated);})}>Create timing-fit alternative</Button>
        {timing.reason&&<p role="status" className="text-xs">{timing.reason}</p>}
        {original && !timing.canFit && Math.abs(timing.delta) > 1 / result.sampleRate && <div className="flex flex-wrap gap-2">
          <Button disabled={blocked} onClick={onRewrite}>Rewrite cue text</Button>
          <Button disabled={blocked || activeWords?.pending} onClick={()=>run(changeDelivery)}>{result.provider === "windows-local" ? "Change stock delivery" : "Choose another voice reference"}</Button>
          {timing.delta > 0 && <Button disabled={blocked || currentCue.start + result.duration > 86400}
            onClick={() => run(() => adoptSpeechResult(result.requestId, "extend"))}>Extend cue and retain reading</Button>}
        </div>}
        {original&&timing.suggestedRate!==null&&<Button disabled={blocked} onClick={()=>{setRate(timing.suggestedRate!);setPitch(result.pitch??1);setLanguage(result.language);setVoiceId(result.voiceId);}}>Use estimated stock rate {timing.suggestedRate}×</Button>}
        {original&&timing.suggestedRate!==null&&<p className="text-xs text-daw-text-secondary">The rate estimate uses the last measured result. Generate again explicitly and check its actual duration; it is not a duration guarantee.</p>}
      </section>}
      {(result.provider==="indicf5-local"||result.provider==="banglabox-local")&&result.language==="Bengali"&&!result.fit&&<fieldset className="space-y-2 rounded border border-daw-border p-2">
        <legend className="text-xs">Compare Bengali readings</legend>
        {canCompare&&comparison&&comparison.provider!=="windows-local"?<div className="flex flex-wrap gap-2">
          <Button disabled={blocked} onClick={()=>{void player.current?.start(comparison.filePath);}}>Play A · {cloneEngines[comparison.provider].name}</Button>
          <Button disabled={blocked} onClick={()=>{void player.current?.start(result.filePath);}}>Play B · {cloneEngines[result.provider].name}</Button>
          {original&&currentCue?.dialogue?.characterId&&<>
            <Button disabled={blocked} onClick={()=>run(()=>castComparisonReading(comparison))}>Cast voice A for character</Button>
            <Button disabled={blocked} onClick={()=>run(()=>castComparisonReading(result))}>Cast voice B for character</Button>
          </>}
        </div>:<>
          <p className="text-xs">{comparison?"Reading A is pinned. Generate or inspect the other engine’s reading of the same Bengali text with the same voice reference.":"Pin this take, then generate or inspect the same line with the other engine."}</p>
          <Button disabled={blocked||result.requestId===comparison?.requestId} onClick={()=>setComparison(result)}>Pin this reading as A</Button>
        </>}
        {comparison&&<Button disabled={blocked} onClick={()=>{if(playingComparison)void player.current?.stop();setComparison(null);}}>Clear comparison</Button>}
      </fieldset>}
      <MediaPreviewControls playButtonRef={playButton} preview={selectedPreview} onPlay={()=>{void player.current?.start(selectedPreview.path);}} onStop={()=>{void player.current?.stop();}} onSeek={time=>{void player.current?.seek(time);}} onVolume={db=>{void player.current?.volume(db);}}/>
      <div className="flex flex-wrap gap-2">{result.narration?<Button disabled={blocked} onClick={()=>run(()=>insertNarration(result.requestId,""))}>Insert narration at playhead</Button>:<Button disabled={blocked||!saved||(cue?.id===result.cue.id&&!original)} onClick={()=>run(()=>adoptSpeechResult(result.requestId,true))}>Use speech result on original cue</Button>}<Button disabled={blocked} onClick={()=>run(()=>adoptSpeechResult(result.requestId,false))}>Keep speech as vocal source</Button></div>
      <WorkflowHelp title="Speech details">Using or keeping the source is one Undo. Dialogue cues retain generated alternatives as takes without replacing an accepted choice. Then use the saved cue's existing vocal insertion control to add audio with native-confirmed Undo/Redo. Output remains available when a request is forgotten.</WorkflowHelp>
    </div>}
    </details>
  </section>;
}

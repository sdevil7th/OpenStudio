import { captionChoices, captionCues, revisionMatches } from "../utils/dialogueVariants";
import { compatibleCueCast, describeTakePlacement, dialogueCueSheet, dialogueWorkflowFilters, matchesCueFilter, takeDisplayName } from "../utils/dialogueCueSheet";
import { reviewTranslation } from "../services/dubbingPreparation";
import { alignmentLanguage } from "../utils/speechWordTiming";
import { cloneEngines, enginesForLanguage } from "../utils/cloneLanguages";
import { primaryLanguage, translationLanguages } from "../utils/cueTranslation";
import { installedSpeechVoices, cloningStatus } from "../services/speechSynthesis";
import { useModelSetupRevision } from "../services/aiSetup";
import { referenceTranscriptionStatus } from "../services/referenceTranscript";
import { CueTranslationPanel } from "./CueTranslationPanel";
import { SpeechSynthesisPanel } from "./SpeechSynthesisPanel";
import { focusCurrentSpeechGeneration, useCueRewrite } from "./useCueRewrite";
import { commitCueDraft, discardCueDraft, editCueDraft as setDraft } from "../services/cueDrafts";
import { WorkflowCueSidebar } from "./WorkflowCueSidebar";
import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { useDialogueRehearsal } from "../store/dialogueRehearsalStore";
import { nativeBridge } from "../services/NativeBridge";
import { detachDialoguePlacement, editProductionDocument } from "../services/productionWorkflows";
import { attachDialogueTake, acceptDialogueTake, dialogueTakeAudition, importDialogueSubtitles, insertAcceptedDialogue, saveDialogueCue } from "../services/dialogue";
import { startDialogueRehearsal, stopDialogueRehearsal } from "../services/dialogueRehearsal";
import { emptyDialogue, type DialogueCue } from "../utils/dialogue";
import { exportSubtitles, type LyricCue, type VocalSource } from "../utils/productionDocument";
import { writeProductionText } from "../services/productionJobs";
import { getProjectActivation } from "../utils/projectLifetime";
import { MediaPreviewController, emptyMediaPreview } from "../services/mediaPreview";
import { VideoReferencePreview } from "./VideoReferencePreview";
import { DialogueWordTiming } from "./DialogueWordTiming";
import { OverlappingDialoguePanel } from "./OverlappingDialoguePanel";
import { DialogueCsvImport } from "./DialogueCsvImport";
import { PictureDialogueDraft } from "./PictureDialogueDraft";
import { DialogueRecordingPanel } from "./DialogueRecordingPanel";
import { useDialogueRecording } from "../store/dialogueRecordingStore";
import {DubbingPreparationPanel} from "./DubbingPreparationPanel";
import { Button, Input, NativeSelect, Textarea } from "./ui";

export function DialoguePanel({run,blocked}:{run:(fn:()=>Promise<unknown>|unknown)=>void;blocked:boolean}) {
  const {document,tracks,selectedClipIds}=useDAWStore(useShallow(s=>({document:s.productionDocument,tracks:s.tracks,selectedClipIds:s.selectedClipIds})));
  const rehearsal=useDialogueRehearsal(useShallow(s=>({active:s.active,phase:s.phase,error:s.error})));
  const recording = useDialogueRecording(s => s.active);
  const id = useDAWStore(useShallow(s => s.productionCueId));
  const current = document.cues.find(c => c.id === id);
  const unsaved = useDAWStore(useShallow(s => s.cueDrafts.get(id)?.value));
  const draft = current ? unsaved ?? current : null;
  const [speechPrompt, setSpeechPrompt] = useState(false);
  const [query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[page,setPage]=useState(0);
  const openSpeech = () => useDAWStore.setState({ productionPanel: "lyrics", productionCueId: id });
  const setupRevision = useModelSetupRevision();
  const [languageInfo,setLanguageInfo]=useState<{key:string;message:string}|null>(null);
  const [caption,setCaption]=useState(""),[linkSource,setLinkSource]=useState("");
  const scriptField = useRef<HTMLTextAreaElement>(null);
  const [generateInline,setGenerateInline]=useState(false);
  const generationToggle = useRef<HTMLButtonElement>(null);
  const takesSummary = useRef<HTMLElement>(null);
  const inlineGeneration = useRef<HTMLDivElement>(null);
  const returnToGeneration = () => {
    setGenerateInline(true);
    const originalProject = getProjectActivation();
    requestAnimationFrame(() => {
      if (getProjectActivation() !== originalProject || useDAWStore.getState().productionCueId !== id) return;
      focusCurrentSpeechGeneration(inlineGeneration.current, generationToggle.current);
    });
  };
  const rewrite = useCueRewrite(current, returnToGeneration);
  const [browseCues, setBrowseCues] = useState(false);
  const setId = (value: string) => {
    setSpeechPrompt(false);setGenerateInline(false);setLinkSource("");
    useDAWStore.setState({ productionCueId: value });
    setBrowseCues(false);
  };
  const [characterId,setCharacterId]=useState(""),[characterName,setCharacterName]=useState(""),[language,setLanguage]=useState("und"),[shift,setShift]=useState(0);
  const [pre,setPre]=useState(2),[post,setPost]=useState(1),[showPicture,setShowPicture]=useState(false);
  const [voiceId,setVoiceId]=useState(""),[label,setLabel]=useState(""),[rights,setRights]=useState<VocalSource["rights"]>("self"),[evidence,setEvidence]=useState(""),[destination,setDestination]=useState("");
  const [preview,setPreview]=useState(emptyMediaPreview);
  const audition=useMemo(()=>new MediaPreviewController(nativeBridge,setPreview),[]);
  const activation=getProjectActivation();
  useLayoutEffect(() => {
    setVoiceId("");
    setLabel("");
    setRights("self");
    setEvidence("");
  }, [activation, id]);
  useEffect(()=>()=>{audition.dispose();void stopDialogueRehearsal();},[audition]);
  useEffect(()=>{void audition.stop();return()=>{void stopDialogueRehearsal();};},[activation,audition]);
  useEffect(() => { void audition.stop(); }, [id, audition]);
  useEffect(()=>{const timer=setInterval(()=>void audition.poll(),100);return()=>clearInterval(timer);},[audition]);
  const sheet = useMemo(() => dialogueCueSheet(document, tracks), [document, tracks]);
  const cues = sheet.cues, characters = document.characters ?? [];
  const results = useMemo(() => sheet.rows.filter(row => matchesCueFilter(row, filter, query)), [sheet, filter, query]);
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(results.length / 24) - 1));
  const saved=!!draft && !unsaved,disabled=blocked||rehearsal.active||recording;
  const d=draft?.dialogue??emptyDialogue(),accepted=d.takes.find(t=>t.id===d.accepted?.takeId);
  const cast=compatibleCueCast(draft,characters.find(ch=>ch.id===d.characterId));
  const update=(change:Partial<DialogueCue>)=>draft&&setDraft({...draft,dialogue:{...d,...change}});
  const newCue=()=>{const start=Math.min(86399,Math.max(0,useDAWStore.getState().transport.currentTime));const cue:LyricCue={id:crypto.randomUUID(),start,end:Math.min(86400,start+4),text:"New dialogue",voiceId:"",kind:"speech",dialogue:{...emptyDialogue(),characterId,language}};editProductionDocument({...document,cues:[...document.cues,cue]},"Add dialogue cue");setId(cue.id);};
  const choices=captionChoices(cues),scope=choices.find(c=>c.value===caption)?.value??choices[0]?.value;
  const root=document.cues.find(c=>c.id===draft?.translation?.source.id);
  const staleTranslation = !!draft?.translation && !revisionMatches(root, draft.translation);
  const row = sheet.byId.get(id), placements = row?.placed ?? [];
  const placement = placements[0], conflictingPlacements = placements.length > 1;
  const timelineStale = row?.flags.includes("Timeline out of date") ?? false;
  const placementSummary = describeTakePlacement(sheet, id);
  const takeInput={label,rights,evidence};
  const selected=tracks.flatMap(t=>t.clips).filter(c=>selectedClipIds.includes(c.id));
  const canAttach=selected.length===1&&!selected[0].linkedVideo&&!selected[0].warp&&!selected[0].launcherStretch&&!selected[0].reversed&&!selected[0].compSessionId&&!selected[0].takes?.length&&(selected[0].playbackRate??1)===1;
  return <div className="relative space-y-4">
    {draft && <nav aria-label="Jump to dialogue controls" className="workflow-review-shortcuts">
      <Button size="sm" disabled={disabled || !saved} onClick={() => generationToggle.current?.focus()}>Jump to speech generation</Button>
      <Button size="sm" onClick={() => takesSummary.current?.focus()}>Jump to retained takes</Button>
    </nav>}
    <WorkflowHelp title="Dialogue workflow">Prepare speech cues, rehearse the arrangement against picture and retain alternatives before accepting a take. Character/language are project labels; they do not add model languages, translation or lip sync. Record directly to a saved cue or attach an existing recording.</WorkflowHelp>
    <details className="rounded border border-daw-border p-3"><summary>Characters and subtitle defaults</summary><div className="mt-3 space-y-3">
      <NativeSelect label="Character to edit / assign on import" value={characterId} options={[{value:"",label:"New / unassigned"},...characters.map(c=>({value:c.id,label:c.name}))]} onChange={v=>{const c=characters.find(c=>c.id===v);setCharacterId(String(v));setCharacterName(c?.name??"");setLanguage(c?.language??"und");}} disabled={disabled} fullWidth/>
      <div className="flex flex-wrap gap-3"><Input label="Character name" value={characterName} onChange={e=>setCharacterName(e.target.value)} disabled={disabled}/><Input label="Character / import language tag" value={language} maxLength={40} onChange={e=>setLanguage(e.target.value)} disabled={disabled}/></div>
      {characters.find(c=>c.id===characterId)?.voiceBinding&&<p className="text-xs">Saved voice: {characters.find(c=>c.id===characterId)?.voiceBinding?.voiceName}. Manage its voice and controls in Speech & Voices using a cue assigned to this character.</p>}
      <p className="text-xs">Use a language tag such as en-US, hi or ja; und means unspecified. Changing a character's default does not rewrite existing cue languages.</p>
      <div className="flex flex-wrap gap-2"><Button disabled={disabled||!characterName.trim()} onClick={()=>run(()=>{const c={...characters.find(ch=>ch.id===characterId),id:characterId||crypto.randomUUID(),name:characterName.trim(),language};editProductionDocument({...document,characters:characterId?characters.map(x=>x.id===characterId?c:x):[...characters,c]},characterId?"Edit dialogue character":"Add dialogue character");setCharacterId(c.id);})}>Save character</Button>
      <Button disabled={disabled||!characterId||cues.some(c=>c.dialogue?.characterId===characterId)} onClick={()=>run(()=>{editProductionDocument({...document,characters:characters.filter(c=>c.id!==characterId)},"Remove unused dialogue character");setCharacterId("");setCharacterName("");})}>Remove unused character</Button></div>
    </div></details>
    <div className="flex flex-wrap items-center gap-2"><Button variant="primary" disabled={disabled} onClick={()=>run(newCue)}>New dialogue at cursor</Button><details><summary className="cursor-pointer px-3 py-2 text-xs">Subtitles</summary><div className="flex flex-wrap items-end gap-2 rounded border border-daw-border p-3"><Input label="Subtitle timeline offset (seconds)" type="number" min={0} max={86400} value={shift} onChange={e=>setShift(Number(e.target.value))} disabled={disabled}/>
      <Button disabled={disabled} onClick={()=>run(async()=>{const activation=getProjectActivation(),before=document,path=await nativeBridge.showOpenDialog("Import speech subtitles","*.srt");if(!path)return;if(activation!==getProjectActivation()||before!==useDAWStore.getState().productionDocument)throw new Error("The project changed during file selection.");await importDialogueSubtitles(path,shift,characterId,language);})}>Import speech SRT</Button>
      <NativeSelect label="Dialogue subtitle language" value={scope??""} options={choices} onChange={v=>setCaption(String(v))} disabled={disabled}/>
      <Button disabled={disabled||!scope} onClick={()=>run(async()=>{const lines=captionCues(cues,scope!);if(!lines.length)throw Error("No selected dialogue for this language.");const text=exportSubtitles(lines),path=await nativeBridge.showSaveDialog("Dialogue-"+scope+".srt","Export speech subtitles","*.srt");if(path)await writeProductionText(path,text);})}>Export speech SRT</Button></div></details></div>
    <DialogueCsvImport disabled={disabled} run={run}/>
    <PictureDialogueDraft disabled={disabled} run={run} onImported={setId}/>
    <div className="workflow-layout"><WorkflowCueSidebar cue={draft ?? undefined} expanded={browseCues} toggle={() => setBrowseCues(open => !open)} action="Choose cue" unsaved={!!unsaved}>
    <div className="grid gap-3"><Input label="Search dialogue, character or language" fullWidth value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><NativeSelect label="Dialogue status filter" fullWidth value={filter} onChange={v=>{setFilter(String(v));setPage(0);}} options={[{value:"all",label:"All dialogue"}, ...dialogueWorkflowFilters.map(value=>({value,label:value})), ...["draft","ready","recorded","needs-review","approved"].map(value=>({value,label:value}))]}/></div>
    <div className="flex flex-wrap gap-2">{results.length>24&&<Button size="sm" aria-label="Previous dialogue page" disabled={!visiblePage} onClick={()=>setPage(visiblePage-1)}>Previous</Button>}<span className="self-center text-xs" role="status">{results.length ? `${results.length} matching · page ${visiblePage+1}` : "No matching dialogue cues"} · {sheet.rows.filter(r=>r.approved).length} approved</span>{results.length>24&&<Button size="sm" aria-label="Next dialogue page" disabled={(visiblePage+1)*24>=results.length} onClick={()=>setPage(visiblePage+1)}>Next</Button>}</div>
    <div aria-label="Dialogue cue sheet" className="workflow-cue-list flex flex-col gap-1">
      {results.slice(visiblePage*24,(visiblePage+1)*24).map(({cue,character,flags})=>(
        <Button key={cue.id} className="workflow-cue-row dialogue-cue-row" disabled={rehearsal.active||recording}
          aria-current={id===cue.id?"true":undefined} variant={id===cue.id?"primary":"ghost"} onClick={()=>setId(cue.id)}>
          <span><span className="dialogue-cue-excerpt">{cue.text}</span><small>{cue.start.toFixed(3)}-{cue.end.toFixed(3)} s · {character?.name??"Unassigned"} · {cue.dialogue?.language??"und"} · {cue.dialogue?.status??"draft"}</small>
            {flags.length>0&&<small className="dialogue-cue-flags">{flags.join(" · ")}</small>}
          </span>
        </Button>
      ))}
    </div>
    </WorkflowCueSidebar><main className="workflow-editor space-y-3">
    {!draft&&<div className="rounded border border-daw-border p-8 text-center text-daw-text-secondary">Select a cue or create one to start dubbing.</div>}
    {draft&&<section aria-label="Dialogue cue editor" className="space-y-3 rounded border border-daw-border p-3">
      {draft.translation&&<section aria-label="Translation review" className="space-y-2 rounded bg-daw-dark p-3"><p className="text-xs">Source ({root?.dialogue?.language??"und"})</p><p>{root?.text}</p>
        <p role="status">{staleTranslation?"Needs translation review":draft.translation.selected?"Selected for delivery":"Alternate translation"}</p>
        <Button disabled={disabled||!saved} onClick={()=>run(()=>reviewTranslation(id))}>Review and select for delivery</Button>
        <Button disabled={disabled||!saved} onClick={()=>run(()=>reviewTranslation(id,true))}>Unlink translation</Button></section>}
      <Textarea ref={scriptField} label="Dialogue text" value={draft.text} maxLength={8000} disabled={disabled} onChange={e=>setDraft({...draft,text:e.target.value})} fullWidth/>
      {rewrite.active && <Button variant="primary" disabled={disabled} onClick={()=>run(rewrite.saveAndReturn)}>
        {unsaved ? "Save and return to generation" : "Return to generation"}
      </Button>}
      <div className="flex flex-wrap gap-3"><NativeSelect label="Cue character" value={d.characterId} disabled={disabled} options={[{value:"",label:"Unassigned"},...characters.map(c=>({value:c.id,label:c.name}))]} onChange={v=>update({characterId:String(v),language:draft.translation?d.language:characters.find(c=>c.id===v)?.language??d.language})}/><Input label="Cue language tag" value={d.language} disabled={disabled} maxLength={40} onChange={e=>update({language:e.target.value})}/><NativeSelect label="Cue review status" value={d.status} disabled={disabled} options={["draft","ready","recorded","needs-review",...(d.accepted?["approved"]:[])].map(value=>({value,label:value}))} onChange={v=>update({status:v as DialogueCue["status"]})}/></div>
      <details className="space-y-3"><summary className="cursor-pointer text-xs text-daw-text-secondary">Timing & review notes</summary>      <div className="flex flex-wrap gap-3"><Input label="Dialogue start (seconds)" type="number" value={draft.start} disabled={disabled} onChange={e=>setDraft({...draft,start:Number(e.target.value)})}/><Input label="Dialogue end (seconds)" type="number" value={draft.end} disabled={disabled} onChange={e=>setDraft({...draft,end:Number(e.target.value)})}/></div>
      <Textarea label="Dialogue review notes" value={d.notes} disabled={disabled} maxLength={4000} onChange={e=>update({notes:e.target.value})} fullWidth/>
<Button disabled={disabled||!!d.accepted} variant="danger" onClick={()=>run(()=>{editProductionDocument({...document,cues:document.cues.filter(c=>c.id!==id)},"Delete dialogue cue");setId("");})}>Delete unapproved cue</Button></details>
      <div className="flex flex-wrap gap-2"><Button variant="primary" aria-label="Save dialogue cue" disabled={disabled} onClick={()=>run(()=>{commitCueDraft(id);rewrite.cancel();})}>Save cue</Button>{unsaved && <Button disabled={disabled} onClick={() => {discardCueDraft(id);rewrite.cancel();}}>Discard draft</Button>}<Button aria-label="Seek dialogue cue" disabled={disabled} onClick={()=>run(()=>useDAWStore.getState().seekTo(draft.start))}>Seek</Button></div>
      {!saved&&<p className="text-xs text-amber-300">Save cue changes before rehearsal, take operations or insertion.</p>}
      {d.status==="needs-review"&&d.accepted&&<p className="text-xs text-amber-300">The previously accepted take is retained. Script, timing or assignment changed; review and accept it again before insertion.</p>}
      <section aria-label="Dialogue rehearsal" className="space-y-2 rounded bg-daw-dark p-3"><div className="flex flex-wrap items-end gap-2"><Button disabled={disabled||!saved} onClick={()=>run(async()=>{await audition.stop();await startDialogueRehearsal(id,pre,post);})}>Rehearse saved cue</Button>{rehearsal.active&&<Button disabled={!rehearsal.active} onClick={()=>run(stopDialogueRehearsal)}>Stop rehearsal</Button>}</div><details><summary className="cursor-pointer pt-2 text-xs text-daw-text-secondary">Rehearsal settings</summary><div className="flex flex-wrap gap-2 pt-2"><Input label="Pre-roll seconds" type="number" min={0} max={10} value={pre} disabled={disabled} onChange={e=>setPre(Number(e.target.value))}/><Input label="Post-roll seconds" type="number" min={0} max={10} value={post} disabled={disabled} onChange={e=>setPost(Number(e.target.value))}/></div></details>
        {rehearsal.active&&<p role="status" className="text-xs">{rehearsal.phase}</p>}{rehearsal.error&&<p role="alert" className="text-xs text-amber-300">{rehearsal.error}</p>}
        <WorkflowHelp title="Dialogue workflow">Plays the arrangement once, including inserted takes. Turn Loop off first. Cues can be up to 10 minutes. Closing this tab stops rehearsal.</WorkflowHelp>
        {rehearsal.active&&<p aria-label="Rehearsal dialogue text" className="rounded border border-daw-border p-2 text-base">{current?.text}</p>}
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={showPicture} onChange={e=>setShowPicture(e.target.checked)}/>Show picture while reviewing dialogue</label>
        {showPicture&&<div className="mx-auto w-full max-w-lg"><VideoReferencePreview/></div>}
      </section>
      {saved&&!draft.translation&&<CueTranslationPanel cue={draft} saved={saved} blocked={disabled} run={run}/>}
      {!draft.translation&&<details><summary>Link existing cue to a source line</summary>
        <NativeSelect label="Original source line" value={linkSource} options={[{value:"",label:"Choose source"},...cues.filter(c=>!c.translation&&c.id!==id&&c.dialogue?.language!==d.language).map(c=>({value:c.id,label:c.text}))]} onChange={v=>setLinkSource(String(v))}/>
        <Button disabled={disabled||!saved||!linkSource} onClick={()=>run(()=>reviewTranslation(id,false,linkSource))}>Link and select translation</Button></details>}
      <p role="status" className="text-xs">{cast && <span>{draft.voiceOverride?"Line voice":"Cast voice"}: {cast.voiceName} ({cast.language}). </span>}{row?.flags.join(" · ")}</p>
      <details><summary>Language tools ({d.language})</summary>
        <p className="text-xs">Translation: {translationLanguages.includes(primaryLanguage(d.language))?"M2M100 supports this language":"Manual translation"}. Word alignment: {alignmentLanguage(d.language)?"Supported":"Manual timing"}. Voice cloning: {enginesForLanguage(primaryLanguage(d.language)).map(p=>cloneEngines[p].name).join(", ")||"Unavailable for this language"}.</p>
        <Button disabled={disabled} onClick={()=>run(async()=>{
          const key=JSON.stringify([activation,id,d.language,setupRevision]),align=alignmentLanguage(d.language);
          const engines=enginesForLanguage(primaryLanguage(d.language));
          const statuses=Promise.allSettled(engines.map(p=>cloningStatus(p)));
          const [stock,clone,words]=await Promise.allSettled([installedSpeechVoices(),statuses,align?referenceTranscriptionStatus(align):Promise.resolve(null)] as const);
          const installed=stock.status==="fulfilled"?stock.value.voices.filter(v=>primaryLanguage(v.language)===primaryLanguage(d.language)).map(v=>v.name):null;
          const engineInfo=engines.map((p,index)=>{
            const status=clone.status==="fulfilled"?clone.value[index]:undefined;
            return cloneEngines[p].name+" ("+(status?.status==="fulfilled"?(status.value.ready?"ready":status.value.available?"requires setup":"unavailable"):"could not check")+")";
          }).join(", ");
          setLanguageInfo({key,message:"Installed stock voices: "+(installed===null?"catalogue unavailable":installed.join(", ")||"none")+". Cloning: "+(engineInfo||"unavailable for this language")+". Alignment: "+(words.status==="fulfilled"&&words.value?.ready?"ready":align?"requires setup":"manual") +"."});
        })}>Check installed language tools</Button>
        {languageInfo?.key===JSON.stringify([activation,id,d.language,setupRevision])&&<p role="status" className="text-xs">{languageInfo.message}</p>}
      </details>
      <Button ref={generationToggle} disabled={disabled||!saved} aria-expanded={generateInline} onClick={()=>setGenerateInline(v=>!v)}>Generate takes for this line</Button>
      {generateInline&&<div ref={inlineGeneration}><SpeechSynthesisPanel key={id} onRewrite={()=>{rewrite.begin();scriptField.current?.focus();}} cue={draft} saved={saved} blocked={disabled} run={run}/></div>}
      <DialogueRecordingPanel cue={draft} saved={saved} blocked={disabled} run={run} />
      <OverlappingDialoguePanel cue={draft} document={document} disabled={disabled||!saved}
        spottingAllowed={saved&&!blocked&&!recording} run={run} />
      {placementSummary&&<p role="status" aria-label="Take placement" className="text-xs break-words">{placementSummary}</p>}
      {conflictingPlacements&&<p role="alert" className="text-xs">Multiple timeline clips claim this cue. Resolve the duplicate clips before replacing a take.</p>}
      <details open={d.takes.length>0||undefined}><summary ref={takesSummary} className="cursor-pointer py-2 text-sm">Recording takes ({d.takes.length})</summary><section aria-label="Dialogue takes" className="space-y-3"><h3 className="font-medium">Retained takes</h3>
        <div className="flex flex-wrap gap-2"><NativeSelect label="Existing vocal source for take" value={voiceId} options={[{value:"",label:"Choose vocal source"},...document.voices.map(v=>({value:v.id,label:v.name}))]} onChange={v=>setVoiceId(String(v))} disabled={disabled}/><Button disabled={disabled||!saved||!voiceId} onClick={()=>run(()=>attachDialogueTake(id,{voiceId}))}>Attach vocal source as take</Button></div>
        <details><summary>Add recording file or selected clip</summary><div className="mt-2 space-y-2"><Input label="Take recording label" value={label} disabled={disabled} onChange={e=>setLabel(e.target.value)}/><NativeSelect label="Recording usage right" value={rights} disabled={disabled} options={[{value:"self",label:"My own recording"},{value:"permission",label:"Speaker's permission"},{value:"licensed",label:"Licensed recording"}]} onChange={v=>setRights(v as VocalSource["rights"])}/><Input label="Recording source / permission details" value={evidence} disabled={disabled} onChange={e=>setEvidence(e.target.value)} fullWidth/>
          <div className="flex flex-wrap gap-2"><Button disabled={disabled||!saved||!label.trim()||!evidence.trim()} onClick={()=>run(async()=>{
            const project = getProjectActivation();
            const path = await nativeBridge.showOpenDialog("Add dialogue take recording","*.wav;*.aiff;*.flac;*.ogg;*.mp3");
            if (!path) return;
            const active = useDAWStore.getState();
            if (project !== getProjectActivation() || document !== active.productionDocument || active.productionPanel !== "dialogue"
                || active.productionCueId !== id || active.cueDrafts.has(id))
              throw new Error("The project or cue changed during file selection.");
            await attachDialogueTake(id, {...takeInput, filePath: path});
          })}>Add take from file</Button><Button disabled={disabled||!saved||!label.trim()||!evidence.trim()||!canAttach} onClick={()=>run(()=>{const c=selected[0];return attachDialogueTake(id,{...takeInput,filePath:c.filePath,offset:c.offset,duration:c.duration});})}>Add selected audio clip as take</Button></div>
          <WorkflowHelp title="Dialogue workflow">Selected clips retain their source window, not clip gain/fades or track FX. Bounce processed, warped, reversed or comped material first. Original files and alternative takes are retained; this does not grant voice-cloning permission.</WorkflowHelp>
        </div></details>
        {d.takes.map(t=>{
          const name=takeDisplayName(t,d.takes);
          const approvalLabel = row?.approved?.id === t.id ? " · Accepted take" : d.accepted?.takeId === t.id ? " · Previously accepted" : "";
          return <div key={t.id} className="space-y-1 rounded bg-daw-dark p-2 text-xs"><p>{name} · {t.duration.toFixed(3)} s{approvalLabel} {t.duration>draft.end-draft.start+1e-7?"· Longer than cue":""}</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={disabled||!saved} onClick={()=>run(async()=>{const preview=await dialogueTakeAudition(id,t.id);await audition.start(preview.filePath,{start:preview.start,end:preview.end});})}>Audition {name}</Button><Button size="sm" disabled={disabled||!saved} onClick={()=>run(()=>acceptDialogueTake(id,t.id))}>Accept {name}</Button><Button size="sm" disabled={disabled||!saved||d.accepted?.takeId===t.id} onClick={()=>run(()=>saveDialogueCue({...draft,dialogue:{...d,takes:d.takes.filter(x=>x.id!==t.id)}}))}>Remove {name}</Button></div>
          <DialogueWordTiming cue={draft} take={t} voice={sheet.voices.get(t.voiceId)} disabled={disabled||!saved}
            spottingAllowed={saved&&!blocked&&!recording} run={run} />
        </div>})}
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={()=>run(()=>audition.stop())}>Stop take audition</Button><span role="status" className="text-xs">Take audition: {preview.state}</span></div>{preview.error&&<p role="alert" className="text-xs">{preview.error}</p>}
        <Button disabled={disabled||!saved||!d.accepted} onClick={()=>run(()=>saveDialogueCue({...draft,dialogue:{...d,accepted:null,status:d.takes.length?"recorded":"draft"}}))}>Clear take acceptance</Button>
        <NativeSelect label={placement?"Independent copy destination":"Accepted dialogue destination"} value={destination} disabled={disabled} options={[{value:"",label:"New audio track"},...tracks.filter(t=>!t.frozen&&!t.linkedVideoOwner&&["audio","ai"].includes(t.type)).map(t=>({value:t.id,label:t.name}))]} onChange={v=>setDestination(String(v))} fullWidth/>
        <Button disabled={disabled||!saved||staleTranslation||d.status!=="approved"||conflictingPlacements} onClick={()=>run(()=>insertAcceptedDialogue(id,destination))}>{placement?(timelineStale?"Replace placed take":"Select placed take"):"Place on timeline"}</Button>
        {d.takes.length>0&&<Button disabled={disabled||!saved} onClick={returnToGeneration}>Return to generation controls</Button>}
        <Button disabled={disabled||!saved||staleTranslation||d.status!=="approved"} onClick={()=>run(()=>insertAcceptedDialogue(id,destination,true))}>Insert independent copy</Button>
        {placement&&<Button disabled={disabled||conflictingPlacements} onClick={()=>run(()=>detachDialoguePlacement(id))}>Detach placed clip</Button>}
        {accepted&&accepted.duration>draft.end-draft.start&&<Button disabled={disabled||!saved} onClick={()=>run(()=>saveDialogueCue({...draft,end:draft.start+accepted.duration}))}>Extend cue to accepted take</Button>}
        <WorkflowHelp title="Dialogue workflow">Place updates the linked clip on its current track. Insert independent copy keeps both readings on the timeline. A longer take requires explicit cue extension and re-acceptance. Changing a script/time/assignment marks acceptance for review and keeps its audio. Preview bypasses track FX; rehearse after insertion to hear the arrangement mix.</WorkflowHelp>
      </section></details>
    </section>}
    <Button aria-label="Open speech generation and vocal sources" disabled={disabled||!current} onClick={() => unsaved ? setSpeechPrompt(true) : openSpeech()}>Generate speech</Button>
    {speechPrompt && unsaved && <section role="group" aria-label="Unsaved dialogue" className="space-y-2 rounded border border-daw-border p-3">
      <p>Use your updated script for speech?</p>
      <div className="flex flex-wrap gap-2">
        <Button autoFocus variant="primary" disabled={disabled} onClick={() => run(() => { commitCueDraft(id); openSpeech(); })}>Save and continue</Button>
        <Button disabled={disabled} onClick={() => { discardCueDraft(id); openSpeech(); }}>Discard and continue</Button>
        <Button onClick={() => setSpeechPrompt(false)}>Stay</Button>
      </div>
    </section>}
    {current&&<p className="text-xs text-daw-text-secondary">{current.start.toFixed(3)}–{current.end.toFixed(3)} s</p>}
    <details className="rounded border border-daw-border p-3"><summary className="cursor-pointer text-sm">Pronunciation, phrases & batches</summary><div className="pt-3"><DubbingPreparationPanel cue={current??null} saved={saved} blocked={disabled} run={run}/></div></details>
    </main></div>
  </div>;
}

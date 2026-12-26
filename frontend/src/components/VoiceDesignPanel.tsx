import {useEffect,useRef,useState} from "react";
import {useShallow} from "zustand/shallow";
import {useProductionJob} from "../services/productionJobs";
import type {CloneReference} from "../utils/speechSynthesis";
import type {LyricCue} from "../utils/productionDocument";
import {cloneLanguages,type CloneLanguageTag} from "../utils/cloneLanguages";
import {directedCueLanguage,canDirectVoiceCue,retainDesignedCue,voiceDesignStatus,setupVoiceDesign,listVoiceDesigns,voiceDesignIssues,loadVoiceDesign,loadReferenceDesign,generateVoiceDesign,saveDesignedReference,deleteVoiceDesign,type VoiceDesignSample} from "../services/voiceDesign";
import {MediaPreviewController,emptyMediaPreview} from "../services/mediaPreview";
import {nativeBridge} from "../services/NativeBridge";
import {MediaPreviewControls} from "./MediaPreviewControls";
import {WorkflowHelp} from "./WorkflowHelp";
import {Button,Checkbox,Input,NativeSelect,Textarea} from "./ui";

export function VoiceDesignPanel({visible,blocked,run,onReference,reference,cue,saved}:{cue:LyricCue|null;saved:boolean;visible:boolean;blocked:boolean;run:(fn:()=>Promise<unknown>|unknown)=>void;onReference:(reference:CloneReference)=>void;reference?:CloneReference}) {
 const setupBusy=useProductionJob(useShallow(s=>s.busy&&s.mode==="speechDesignSetup"));
 const [status,setStatus]=useState<Awaited<ReturnType<typeof voiceDesignStatus>>|null>(null),[download,setDownload]=useState(false);
 const [label,setLabel]=useState("Original voice"),[description,setDescription]=useState(""),[script,setScript]=useState("This original voice is being designed for my project. I can listen to this sample and decide how it should sound.");
 const [language,setLanguage]=useState<CloneLanguageTag>("en");
 const [samples,setSamples]=useState<VoiceDesignSample[]>([]),[sampleId,setSampleId]=useState(""),[sample,setSample]=useState<VoiceDesignSample|null>(null);
 const [issues,setIssues]=useState<Array<{id:string;error:string}>>([]);
 const [scope,setScope]=useState(""),[start,setStart]=useState(0),[duration,setDuration]=useState(5),[reviewed,setReviewed]=useState(false),[preview,setPreview]=useState({...emptyMediaPreview});
 const player=useRef<MediaPreviewController|null>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;const controller=new MediaPreviewController(nativeBridge,setPreview);player.current=controller;return()=>{alive.current=false;controller.dispose();player.current=null;};},[]);
 useEffect(()=>{if(!visible){void player.current?.stop();return;}if(preview.state!=="playing"&&preview.state!=="loading")return;const timer=setInterval(()=>void player.current?.poll(),250);return()=>clearInterval(timer);},[visible,preview.state,player]);
 useEffect(()=>{void player.current?.stop();},[sample?.id,player]);
 useEffect(()=>{if(!visible||!setupBusy)return;let retired=false,pending=false;const update=async()=>{if(pending)return;pending=true;try{const next=await voiceDesignStatus();if(!retired&&alive.current)setStatus(next);}catch{}finally{pending=false;}};void update();const timer=setInterval(()=>void update(),1000);return()=>{retired=true;clearInterval(timer);};},[visible,setupBusy]);
 const refresh=async()=>{
   const next=await voiceDesignStatus();
   if(!alive.current)return;
   setStatus(next);
   if(!next.available)return;
   const catalog=await listVoiceDesigns(),problems=await voiceDesignIssues();
   if(alive.current){setSamples(catalog);setIssues(problems);}
 };
 const choose=(value:VoiceDesignSample)=>{setSample(value);setSampleId(value.id);setStart(0);setDuration(Math.floor(Math.min(15,value.duration)*1000)/1000);setReviewed(false);};
 const invalidate=()=>{setSample(null);setReviewed(false);};
 const interval=!!sample&&Number.isFinite(start)&&start>=0&&Number.isFinite(duration)&&duration>=3&&duration<=15&&start+duration<=sample.duration+1/24000;
 const display=sample&&preview.path!==sample.filePath?{...preview,path:sample.filePath,state:"stopped" as const,position:0,duration:sample.duration}:preview;
 if(status&&!status.available)return <p role="status" className="text-xs">Voice design needs a supported local Qwen3-TTS runtime. Open the voice setup panel to check requirements.</p>;
 return <section aria-label="Original voice design" className="space-y-3 rounded border border-daw-border p-3">
  <div className="flex items-center justify-between gap-2"><h4 className="font-medium">Design an original voice</h4><span className="text-xs text-daw-text-secondary">Optional · experimental</span></div>
  <Button size="sm" disabled={blocked} onClick={()=>run(refresh)}>Check voice design setup</Button>
  {status&&<p role="status" className="text-xs">{status.ready?"Voice design ready":!status.runtimeReady?"Set up local voice reference first":"Optional voice design model needs setup"}</p>}
  {setupBusy&&status&&<div className="space-y-1 text-xs"><progress aria-label="Voice design model download" max={status.downloadBytes} value={status.presentBytes} className="h-2 w-full accent-daw-accent"/><p>Downloading and verifying · {(status.presentBytes/1e9).toFixed(2)} / 4.52 GB</p></div>}
  {status?.available&&status.runtimeReady&&<details className="space-y-2"><summary className="cursor-pointer text-xs text-daw-text-secondary">{status.ready?"Repair voice design setup":"Set up voice design"}</summary>
   <p className="text-xs leading-relaxed">Qwen3-TTS 1.7B VoiceDesign · 4.52 GB download · CPU · 24 GiB RAM recommended · 12 GiB free disk for setup. Reuses the installed local speech environment. Ten languages, under 20 seconds per sample. Download only; your description and audio stay on this computer.</p>
   <Checkbox label="Download the optional pinned VoiceDesign model (Apache 2.0)" checked={download} disabled={blocked} onChange={e=>setDownload(e.target.checked)}/>
   <Button disabled={blocked||!download} onClick={()=>run(async()=>{const next=await setupVoiceDesign();if(alive.current){setStatus(next);setDownload(false);}})}>Set up optional voice design</Button>
  </details>}
  {saved && cue && canDirectVoiceCue(cue) && <Button size="sm" disabled={blocked} onClick={()=>{setScript(cue.text.trim());setLanguage(directedCueLanguage(cue)!.tag);invalidate();}}>Use saved cue as script</Button>}
  <Input label="Original voice name" value={label} maxLength={200} disabled={blocked} onChange={e=>{setLabel(e.target.value);invalidate();}} fullWidth/>
  {reference?.origin&&<Button size="sm" disabled={blocked} onClick={()=>run(async()=>{const words=await loadReferenceDesign(reference);if(alive.current){setDescription(words);setLabel(reference.label);invalidate();}})}>Load protected reference design</Button>}
  <Textarea label="Voice description" value={description} maxLength={600} disabled={blocked} onChange={e=>{setDescription(e.target.value);invalidate();}} fullWidth/>
  <NativeSelect label="Original voice language" value={language} disabled={blocked} options={cloneLanguages.map(l=>({value:l.tag,label:l.name}))} onChange={value=>{setLanguage(value as CloneLanguageTag);invalidate();}}/>
  <details><summary className="cursor-pointer text-xs text-daw-text-secondary">Sample script</summary><Textarea label="Voice design sample script" value={script} maxLength={160} disabled={blocked} onChange={e=>{setScript(e.target.value);invalidate();}} fullWidth/></details>
  <Button variant="primary" disabled={blocked||!status?.ready||!label.trim()||!description.trim()||!script.trim()} onClick={()=>run(async()=>{const generated=await generateVoiceDesign(description,script,label,language);if(alive.current){choose(generated);const catalog=await listVoiceDesigns();if(alive.current)setSamples(catalog);}})}>Generate original voice sample</Button>
  {!!samples.length&&<div className="space-y-2"><NativeSelect label="Saved voice designs" value={sampleId} options={[{value:"",label:"Choose a saved sample"},...samples.map(s=>({value:s.id,label:s.label+" · "+s.duration.toFixed(2)+" s"}))]} disabled={blocked} onChange={v=>{setSampleId(String(v));invalidate();}} fullWidth/><Button size="sm" disabled={blocked||!sampleId} onClick={()=>run(async()=>{const saved=await loadVoiceDesign(sampleId);if(alive.current){setDescription(saved.description);setScript(saved.text);setLanguage(saved.sample.language??"en");setLabel(saved.sample.label);choose(saved.sample);}})}>Load saved design</Button></div>}
  {issues.map(issue=><div key={issue.id} className="text-xs"><p role="alert">{issue.error}</p><Button disabled={blocked} onClick={()=>run(async()=>{await deleteVoiceDesign(issue.id);await refresh();})}>Delete unreadable design sample</Button></div>)}
  {sample&&display&&<div className="space-y-3 rounded bg-daw-dark p-3">
   <p className="text-xs">{sample.label} · {sample.duration.toFixed(3)} s · original synthetic voice</p>
   <MediaPreviewControls preview={display} onPlay={()=>run(()=>player.current?.start(sample.filePath))} onStop={()=>run(()=>player.current?.stop())} onSeek={t=>{void player.current?.seek(t);}} onVolume={db=>{void player.current?.volume(db);}}/>
   <Input label="Designed voice allowed use" value={scope} maxLength={1000} disabled={blocked} onChange={e=>{setScope(e.target.value);setReviewed(false);}} fullWidth/>
   <details><summary className="cursor-pointer text-xs text-daw-text-secondary">Reference interval</summary><div className="flex flex-wrap gap-2 pt-2"><Input label="Designed reference start (seconds)" type="number" min={0} step={.001} value={start} disabled={blocked} onChange={e=>{setStart(Number(e.target.value));setReviewed(false);}}/><Input label="Designed reference duration (seconds)" type="number" min={3} max={15} step={.001} value={duration} disabled={blocked} onChange={e=>{setDuration(Number(e.target.value));setReviewed(false);}}/></div></details>
   {sample.duration<3&&<p className="text-xs text-amber-300">A reference needs 3–15 seconds. Generate a longer sample script.</p>}
   <Checkbox label="I reviewed this original synthetic sample and its intended use" checked={reviewed} disabled={blocked} onChange={e=>setReviewed(e.target.checked)}/>
   <Button disabled={blocked||!reviewed||!scope.trim()||!interval} onClick={()=>run(async()=>{await player.current?.stop();const reference=await saveDesignedReference(sample,{label:sample.label,scope,start,duration,confirmed:reviewed});if(alive.current){setReviewed(false);onReference(reference);}})}>Save designed voice as protected reference</Button>
   {saved && cue && canDirectVoiceCue(cue) && directedCueLanguage(cue)?.tag===(sample.language??"en") && script.trim()===cue.text.trim() && <Button disabled={blocked||!reviewed} onClick={()=>run(async()=>{await player.current?.stop();await retainDesignedCue(cue.id,sample);setReviewed(false);})}>Retain performance as cue take</Button>}
   <Button size="sm" disabled={blocked} onClick={()=>run(async()=>{await player.current?.stop();await deleteVoiceDesign(sample.id);if(alive.current){setSample(null);setSampleId("");const catalog=await listVoiceDesigns();if(alive.current)setSamples(catalog);}})}>Delete design preview sample</Button>
  </div>}
  <WorkflowHelp title="Original voice design">Describe the delivery, such as a measured whisper or excited announcement, and use the saved cue as the script. Its saved language is selected automatically. Written direction can request mood and pacing. Timed emotion curves, breaths and laughs have no dedicated controls. Retain a reviewed performance for the cue before deleting its preview. Descriptions create new synthetic voice samples; they do not edit a person's recording. OpenStudio protects sample descriptions with your local account. Saving a reviewed 3–15 second interval creates an encrypted reference with its design/model fingerprints. Select it in Voice reference and save it for a character to reuse the same source audio across cues. Its final speech uses the existing ten-language cloning adapter. Voice quality, attribute matching and likeness require audition. Generated preview WAVs remain separate local samples until deleted; deleting a preview preserves saved references and accepted speech. No automatic generation, character rebinding or output acceptance occurs.</WorkflowHelp>
 </section>;
}

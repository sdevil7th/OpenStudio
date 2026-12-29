import { bindingFor } from "../utils/dialogueVariants";

import {WorkflowHelp} from "./WorkflowHelp";
import {useEffect,useRef,useState} from "react";
import {useShallow} from "zustand/shallow";
import {useDAWStore} from "../store/useDAWStore";
import type {LyricCue} from "../utils/productionDocument";
import {planSpeechPhrases,type PhraseAnchor} from "../utils/speechPreparation";
import {applyPhraseAnchors,savePronunciations,prepareSpeechGroups,changedSceneQueue,runSpeechGroups,speechBatchList,inspectSpeechBatch,runSpeechBatch,retrySpeechBatch,forgetSpeechBatch,type SpeechBatch} from "../services/dubbingPreparation";
import {adoptSpeechResult} from "../services/speechSynthesis";
import {Button,Checkbox,Input,NativeSelect,Textarea} from "./ui";

export function DubbingPreparationPanel({cue,saved,blocked,run}:{cue:LyricCue|null;saved:boolean;blocked:boolean;run:(fn:()=>Promise<unknown>|unknown)=>void}) {
 const {document,projectId}=useDAWStore(useShallow(s=>({document:s.productionDocument,projectId:s.projectPersistentId})));
 const [dictionary,setDictionary]=useState(""),[dictionaryDirty,setDictionaryDirty]=useState(false),[anchors,setAnchors]=useState<PhraseAnchor[]>([]),[reviewed,setReviewed]=useState(false);
 const [selected,setSelected]=useState<string[]>([]),[page,setPage]=useState(0),[batches,setBatches]=useState<Awaited<ReturnType<typeof speechBatchList>>>([]),[batchId,setBatchId]=useState(""),[batch,setBatch]=useState<SpeechBatch|null>(null);
 const generation=useRef(0);
 useEffect(()=>{++generation.current;setSelected([]);setPage(0);setBatch(null);setBatchId("");setBatches([]);setDictionaryDirty(false);setAnchors([]);setReviewed(false);return()=>{++generation.current;};},[projectId]);
 useEffect(()=>{if(!dictionaryDirty)setDictionary((document.speechPreparation?.dictionary??[]).filter(e=>!e.lineId&&!e.characterId&&!e.occurrence).map(e=>`${e.language} | ${e.from} | ${e.to}`).join("\n"));},[document.speechPreparation,dictionaryDirty]);
 useEffect(()=>{setAnchors([]);setReviewed(false);},[cue?.id,cue?.text,cue?.start,cue?.end]);
 const publish=async<T,>(task:()=>Promise<T>,accept:(v:T)=>void)=>{const ticket=generation.current;const value=await task();if(ticket===generation.current)accept(value);};
 const refresh=()=>publish(speechBatchList,setBatches);
 const eligible = document.cues.filter(c => bindingFor(c, document.characters?.find(ch => ch.id === c.dialogue?.characterId)));
 return <section aria-label="Dubbing preparation" className="space-y-3 rounded border border-daw-border p-3">
  <h3 className="font-medium">Dubbing preparation</h3>
  <details className="space-y-2"><summary>Project pronunciation dictionary</summary>
   <WorkflowHelp title="Dictionary matching">Use one language | written text | spoken spelling entry per line (up to 64). und applies to every language. Exact, case-sensitive literal substitutions use the longest match once. Review the spoken preview before generation; original cue text stays intact.</WorkflowHelp>
   <Textarea label="Pronunciation dictionary" value={dictionary} disabled={blocked} onChange={e=>{setDictionary(e.target.value);setDictionaryDirty(true);}} fullWidth/>
   <Button disabled={blocked||!dictionaryDirty} onClick={()=>run(()=>{savePronunciations(dictionary);setDictionaryDirty(false);})}>Save pronunciation dictionary</Button>
   <Button disabled={blocked||!dictionaryDirty} onClick={()=>setDictionaryDirty(false)}>Discard dictionary draft</Button>
   <p className="text-xs">Saving is a project edit with Undo. Existing results retain the exact substitutions used. Spellings are plain text; pronunciation and likeness require audition.</p>
  </details>
  <details className="space-y-2"><summary>Editable phrase timing and long scripts</summary>
   <WorkflowHelp title="Preparation details">Prepare a saved, unrecorded cue as phrases of up to 160 characters. Initial timing is proportional to text length. Adjust every boundary to picture and review the whole script before applying.</WorkflowHelp>
   <Button disabled={blocked||!saved||!cue||!!cue.voiceId||!!cue.dialogue?.takes.length} onClick={()=>run(()=>{if(cue){setAnchors(planSpeechPhrases(cue.text,cue.start,cue.end));setReviewed(false);}})}>Plan speech phrases</Button>
   {anchors.map((a,i)=><div key={i} className="space-y-2 rounded border border-daw-border p-2">
    <div className="flex flex-wrap gap-2"><Input label={`Phrase ${i+1} start`} type="number" min={cue?.start} max={cue?.end} step={.001} value={a.start} disabled={blocked} onChange={e=>{setReviewed(false);setAnchors(v=>v.map((p,n)=>n===i?{...p,start:Number(e.target.value)}:p));}}/><Input label={`Phrase ${i+1} end`} type="number" step={.001} value={a.end} disabled={blocked} onChange={e=>{setReviewed(false);setAnchors(v=>v.map((p,n)=>n===i?{...p,end:Number(e.target.value)}:p));}}/></div>
    <Textarea label={`Phrase ${i+1} text`} value={a.text} disabled={blocked} onChange={e=>{setReviewed(false);setAnchors(v=>v.map((p,n)=>n===i?{...p,text:e.target.value}:p));}} fullWidth/>
   </div>)}
   {!!anchors.length&&<><Checkbox label="I reviewed every phrase boundary and preserved the full script" checked={reviewed} disabled={blocked} onChange={e=>setReviewed(e.target.checked)}/><Button disabled={blocked||!saved||!reviewed} onClick={()=>run(()=>{if(cue){applyPhraseAnchors(cue.id,anchors);setAnchors([]);setReviewed(false);}})}>Apply reviewed phrase cues</Button></>}
   <p className="text-xs">Apply replaces the source cue with the reviewed phrases in one Undo step.</p>
  </details>

  <details className="space-y-2"><summary>Resumable speech cue batches</summary>
   <Button disabled={blocked} onClick={()=>run(()=>publish(()=>changedSceneQueue(document),ids=>{setSelected(ids);setPage(0);}))}>Select changed cues</Button><span className="text-xs">{selected.length} queued for preparation</span>
   <WorkflowHelp title="Preparation details">Select cast cues across the scene. Each group of up to 16 has a resumable journal. Preparation checks availability and captures exact cue, binding and dictionary controls. A batch runs one request at a time; completed audio stays in speech history for explicit audition/adoption/acceptance.</WorkflowHelp>
   {eligible.slice(page*24,(page+1)*24).map(c=><Checkbox key={c.id} label={`${c.start.toFixed(3)} s · ${c.text.slice(0,80)}`} checked={selected.includes(c.id)} disabled={blocked} onChange={e=>setSelected(v=>e.target.checked?[...v,c.id]:v.filter(id=>id!==c.id))}/>)}
   <div className="flex flex-wrap gap-2"><Button disabled={blocked||!page} onClick={()=>setPage(p=>p-1)}>Previous batch cues</Button><Button disabled={blocked||(page+1)*24>=eligible.length} onClick={()=>setPage(p=>p+1)}>Next batch cues</Button><Button disabled={blocked||!selected.length} onClick={()=>run(()=>publish(()=>prepareSpeechGroups(selected),groups=>{setBatch(groups[0]);setBatchId(groups[0].batchId);void refresh();}))}>Prepare selected speech batch</Button></div>
   <Button disabled={blocked} onClick={()=>run(refresh)}>Refresh speech batches</Button>
   <NativeSelect label="Retained speech batch" value={batchId} disabled={blocked} options={[{value:"",label:"Choose batch"},...batches.map(b=>({value:b.batchId,label:(b.groupCount?`Group ${(b.groupIndex??0)+1}/${b.groupCount} · `:"")+b.batchId.slice(0,8)+" · "+new Date(b.modifiedAt).toLocaleString()}))]} onChange={v=>{setBatchId(String(v));setBatch(null);}} fullWidth/>
   <Button disabled={blocked||!batchId} onClick={()=>run(()=>publish(()=>inspectSpeechBatch(batchId),setBatch))}>Inspect speech batch</Button>
   {batch&&<div className="space-y-2">
    {batch.entries.map((e,i)=><div key={String(e.options.requestId)} className="rounded border border-daw-border p-2 text-xs"><p>{i+1}. {e.state} · {String(e.options.text)}{e.error?` · ${e.error}`:""}</p>{e.state==="done"&&<Button disabled={blocked} onClick={()=>run(()=>adoptSpeechResult(String(e.options.requestId),true))}>Use batch result {i+1} as cue take</Button>}</div>)}
    {batch.groupCount&&batch.groupCount>1&&<Button disabled={blocked} onClick={()=>run(()=>{
      const ticket=generation.current;
      return runSpeechGroups(batch,v=>{if(ticket===generation.current){setBatch(v);setBatchId(v.batchId);}});
    })}>Run or resume all {batch.groupCount} groups</Button>}
    <Button disabled={blocked||batch.entries.every(e=>e.state==="done")} onClick={()=>run(async()=>{try{await publish(()=>runSpeechBatch(batch),setBatch);}finally{await publish(()=>inspectSpeechBatch(batch.batchId),setBatch);}})}>Run or resume reviewed batch</Button>
    <Button disabled={blocked||!batch.entries.some(e=>!["done","queued"].includes(e.state))} onClick={()=>run(()=>publish(()=>retrySpeechBatch(batch),setBatch))}>Prepare retry for unfinished cues</Button>
    <Button disabled={blocked} onClick={()=>run(async()=>{await forgetSpeechBatch(batch.batchId);setBatch(null);setBatchId("");await refresh();})}>Forget batch journal</Button>
   </div>}
   <WorkflowHelp title="Batch recovery and limits">Cancel/Recheck uses the task controls below. Resume skips verified completed requests; errors stop the batch. Retry is explicit and creates new request identities. Changed cues/bindings/dictionaries require a new batch. Journals are local to this computer; generated audio travels after adoption/collection. Forgetting a journal keeps audio and speech history. Cloned cues in the same batch can reuse the verified model and reference prompt until the batch ends.</WorkflowHelp>
  </details>
 </section>;
}

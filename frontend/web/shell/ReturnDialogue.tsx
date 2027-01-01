import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {readDialogueReturn} from '../archive'
import {clock,type Session,type Media} from '../session'
import {rangeSeconds} from '../stream/range'
import {createDialogueReturn,planDialogueReturn,type DialogueBank} from './dialogueReturn'

export function ReturnDialogue({doc,media,submit,stop}:{
  doc:Session;media:Media;stop:()=>void
  submit:(create:()=>ReturnType<typeof createDialogueReturn>)=>void
}){
  const [original,zip]=useState<File>()
  const [updated,project]=useState<File>()
  const [bank,show]=useState<DialogueBank>()
  const [chosen,select]=useState<string[]>([])
  const [line,index]=useState(0)
  const [confirmed,confirm]=useState(false)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const pending=useRef<AbortController|undefined>(undefined)
  const preview=useMemo(()=>{
    if(!bank||!chosen.length)return
    try{return {plan:planDialogueReturn(doc,media,bank,chosen)}}
    catch(e){return {error:e instanceof Error?e.message:'Check the selected recordings.'}}
  },[bank,chosen,doc,media])
  const plan=preview?.plan
  const active=bank?.lines[line]
  function cancel(){
    pending.current?.abort()
    pending.current=undefined
    wait(false);confirm(false)
  }
  function clear(){
    cancel();select([]);show(undefined);index(0);warn('')
  }
  useLayoutEffect(()=>{
    clear()
    const hide=()=>{if(document.hidden)cancel()}
    window.addEventListener('pagehide',cancel)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      window.removeEventListener('pagehide',cancel)
      document.removeEventListener('visibilitychange',hide)
      pending.current?.abort()
      pending.current=undefined
    }
  },[doc,media])
  async function review(){
    if(!original||pending.current||document.hidden)return
    stop()
    clear()
    const ctrl=pending.current=new AbortController()
    wait(true)
    try{
      const result=await readDialogueReturn(original,updated,ctrl.signal)
      if(!ctrl.signal.aborted&&pending.current===ctrl&&!document.hidden)show(result)
    }catch(e){
      if(!ctrl.signal.aborted)warn(e instanceof Error?e.message:'Check your original dialogue ZIP.')
    }finally{if(pending.current===ctrl){pending.current=undefined;wait(false)}}
  }
  function picker(native:boolean){
    const label=native?'Choose edited desktop project':'Choose original dialogue ZIP'
    return <label className="choice relative overflow-hidden">{label}
      <input type="file" accept={native?'.osproj':'.zip'} aria-label={label} disabled={busy}
        className="absolute inset-0 h-full w-full min-w-0 opacity-0" onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(!file)return
          clear()
          project(native?file:undefined)
          if(!native)zip(file)
        }}/>
    </label>
  }
  return <details onToggle={e=>{if(!e.currentTarget.open){clear();zip(undefined);project(undefined)}}}>
    <summary className="min-h-11 cursor-pointer py-2">Return desktop dialogue</summary>
    <div className="grid min-w-0 grid-cols-1 gap-2 text-sm [overflow-wrap:anywhere]">
      <p>Choose the original Approved-dialogue.zip. For changes to the script, timing or selected take, also choose the matching desktop .osproj.</p>
      <p className="text-xs text-amber-200">Audio comes only from the ZIP, even if desktop files were replaced. Import new or changed audio separately. Desktop effects and track edits stay on desktop.</p>
      {picker(false)}
      {original&&<>
        <p>Original ZIP selected · {(original.size/1048576).toFixed(2)} MiB</p>
        {picker(true)}
        {updated?<button className="choice" disabled={busy} onClick={()=>{clear();project(undefined)}}>Remove edited project</button>:
          <p>No edited project selected. Review the original takes.</p>}
        {busy?<button className="choice" onClick={cancel}>Cancel dialogue check</button>:
          <button className="choice" onClick={()=>void review()}>Review dialogue recordings</button>}
      </>}
      {error&&<p role="alert" className="text-amber-200">{error}</p>}
      {bank&&active&&<>
        <p>{updated?'Edited desktop timing':'Original ZIP timing'} · {bank.lines.length} lines</p>
        {!!bank.desktopOnly.length&&<p className="text-amber-200">
          Line times and take trims carry over. Keep your desktop project for {bank.desktopOnly.join(', ')}.
        </p>}
        <label>Returned line
          <select className="choice w-full min-w-0" value={line} onChange={e=>{index(+e.target.value);confirm(false)}}>
            {bank.lines.map(({id,cue,takes},i)=><option key={id} value={i}>
              {i+1} · {cue.line?.speaker} · {clock(cue.from)} · {takes.filter(t=>chosen.includes(t.id)).length} chosen
            </option>)}
          </select>
        </label>
        <p>{active.cue.line?.speaker} · {active.cue.line?.language} · {clock(active.cue.from)} – {clock(active.cue.to)}</p>
        <p className="max-h-24 overflow-auto whitespace-pre-wrap text-sky-200">{active.cue.text}</p>
        {active.takes.map((take,i)=><div className="rounded border border-neutral-700 p-2" key={take.id}>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0" checked={chosen.includes(take.id)} onChange={e=>{
              select(e.target.checked?[...chosen,take.id]:chosen.filter(id=>id!==take.id))
              confirm(false)
            }}/>
            <span className="min-w-0">{line+1}.{i+1} · {take.label} · {take.accepted?'Desktop choice':'Other take'}</span>
          </label>
          <p className="text-xs">Source {rangeSeconds(take.offset)} s · Duration {rangeSeconds(take.length)} s</p>
          {active.cue.from+take.length>active.cue.to&&<p className="text-amber-200">This clip extends beyond the end of the line.</p>}
          <p className="max-h-24 overflow-auto whitespace-pre-wrap text-xs">{take.rights} · {take.evidence}</p>
        </div>)}
        <p role="status">Selected across all lines · {chosen.length}</p>
        {preview?.error&&<p role="alert" className="text-amber-200">{preview.error}</p>}
        {plan&&<>
          <p>Append {plan.additions.length} unapproved lines and {plan.lanes.length} new muted tracks. Existing cues and approvals stay unchanged. Review the new clips in Overlapping audio.</p>
          <details>
            <summary className="min-h-11 cursor-pointer py-2">Selected takes and credits for Project notes</summary>
            <ol className="max-h-36 overflow-auto">{plan.rows.map(row=><li key={row.take.id}>{row.name} · {row.line.cue.line?.speaker} · {clock(row.line.cue.from)}</li>)}</ol>
            <p className="max-h-36 overflow-auto whitespace-pre-wrap text-xs">{plan.receipt}</p>
          </details>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
            I have permission to copy these recordings, including audio outside the desktop trims, and their credits into this project, backups and sync.
          </label>
          <button className="action primary w-full" disabled={!confirmed} onClick={()=>{
            if(!confirmed||document.hidden)return
            confirm(false)
            submit(()=>createDialogueReturn(doc,media,plan,confirmed))
          }}>Add muted candidates</button>
        </>}
      </>}
    </div>
  </details>
}

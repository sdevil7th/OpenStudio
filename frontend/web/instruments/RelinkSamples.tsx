import {useEffect,useRef,useState} from 'react'
import type {Snapshot} from '../library'
import {clock,RATE,type Source} from '../session'
import {padWindow,sources,type PadBank} from './padBank'
import {acceptRelink,planRelink} from './sampleRelink'

type Plan=ReturnType<typeof planRelink>

export function RelinkSamples({state,bank,index,decode,stop,commit}:{
  state:Snapshot;bank:PadBank;index:number
  decode:(file:File,signal:AbortSignal)=>Promise<Source>
  stop():void;commit(next:Snapshot):Promise<void>
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const pending=useRef<AbortController|undefined>(undefined)
  const [open,setOpen]=useState(false)
  const [reading,read]=useState(false)
  const [saving,save]=useState(false)
  const [plan,review]=useState<Plan>()
  const [filename,name]=useState('')
  const [error,warn]=useState('')
  const [reset,approve]=useState(false)
  const id=bank[index]!.id
  const clips=open?sources(state.doc):[]
  const over=plan?.numbers.filter(n=>padWindow(plan.next.doc.pads![n-1]!,plan.clip.length).length>48*RATE)
  const current=clips.find(c=>c.id===id)
  useEffect(()=>{
    function cancel(){pending.current?.abort()}
    function hidden(){if(document.hidden) cancel()}
    window.addEventListener('pagehide',cancel)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',cancel)
      document.removeEventListener('visibilitychange',hidden)
      cancel()
    }
  },[])
  function clear(){
    review(undefined)
    name('')
    approve(false)
    warn('')
  }
  function close(){
    if(saving) return
    pending.current?.abort()
    dialog.current?.close()
    setOpen(false)
    clear()
  }
  async function choose(value:File|string){
    clear()
    if(!value) return
    const ctl=pending.current=new AbortController()
    read(true)
    try{
      const audio=typeof value==='string'?value:await decode(value,ctl.signal)
      ctl.signal.throwIfAborted()
      review(planRelink(state,{index,bank},audio))
      if(typeof value!=='string') name(value.name)
    }catch(e){
      if(!ctl.signal.aborted) warn(e instanceof Error?e.message:'Could not open the replacement.')
    }finally{
      pending.current=undefined
      read(false)
    }
  }
  async function apply(){
    if(!plan || saving) return
    save(true)
    try{await commit(acceptRelink(plan,state,{index,bank},reset))}
    catch(e){warn(e instanceof Error?e.message:'Could not save these pads.')}
    finally{save(false)}
  }
  return <>
    <button className="choice" onClick={()=>{stop();setOpen(true);dialog.current?.showModal()}}>Relink sample across pads</button>
    <dialog ref={dialog} aria-label="Relink sample" data-saving={saving}
      className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-sm text-zinc-100"
      onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
      {open&&<div className="grid min-w-0 gap-3">
        <h2 className="font-semibold">Relink sample</h2>
        <p className="min-w-0 [overflow-wrap:anywhere]">Pad {index+1} · <bdi>{current?.name??'Missing clip'}</bdi>. Replace this source on every pad that uses it. Key ranges, velocity layers, pitch and level stay the same.</p>
        <label className="min-w-0">Replacement clip
          <select className="choice truncate" disabled={reading||saving} value={plan&&!plan.imported?plan.clip.id:''} onChange={e=>void choose(e.target.value)}>
            <option value="">Choose a project clip</option>
            {clips.map((c,i)=>c.id!==id&&<option key={c.id} value={c.id}>{i+1} · {c.name} · {clock(c.start)}</option>)}
          </select>
        </label>
        <label className="min-w-0">Or choose a new sample · up to 30 seconds
          <input className="block min-h-11 w-full min-w-0" type="file" accept="audio/*,.wav" disabled={reading||saving}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file)}}/>
        </label>
        {reading&&<p role="status">Reading sample…</p>}
        {plan&&<>
          <p className="min-w-0 [overflow-wrap:anywhere]" role="status">Pads {plan.numbers.join(', ')} → <bdi>{filename||plan.clip.name}</bdi> · {clock(plan.clip.length)}
            {plan.imported?' · one new muted track':''}</p>
          {(plan.clip.level?.muted || plan.clip.level?.gain===0)&&<p className="text-amber-300">This clip is silent. Its levels also affect the pads.</p>}
          {!!over?.length&&<p className="text-amber-300">Pads {over.join(', ')} exceed 48 seconds at this pitch. Shorten the sample or raise the pitch before playing.</p>}
          {!!plan.resets.length&&<label className="flex min-h-11 items-center gap-2 text-amber-300">
            <input type="checkbox" disabled={saving} checked={reset} onChange={e=>approve(e.target.checked)}/>
            Reset loop markers on pads {plan.resets.join(', ')} to the full sample. Their loop ends exceed its length.
          </label>}
          <p>Saves the entire pad bank. Original clips stay in place. A draft scene queue will close without inserting.</p>
          <button className="action primary" disabled={saving||!!plan.resets.length&&!reset} onClick={()=>void apply()}>Relink and save bank</button>
        </>}
        {error&&<p className="text-amber-300" role="alert">{error}</p>}
        <button className="action secondary" disabled={saving} onClick={close}>Cancel</button>
      </div>}
    </dialog>
  </>
}

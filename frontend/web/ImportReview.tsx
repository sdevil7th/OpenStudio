import {useMemo,useState} from 'react'
import {ArrowDown,ArrowUp} from 'lucide-react'
import {arrange,type Placement,type Stage} from './importBatch'
import {channelsOf,clock,framesOf,storageBytes} from './session'
import {mib} from './projectLibrary'

interface Props {
  stage:Stage
  submit(stage:Stage,result:ReturnType<typeof arrange>):Promise<void>
  cancel():void
  tempoReview:boolean
}
export function ImportReview({stage,submit,cancel,tempoReview}:Props){
  const [items,reorder]=useState(stage.items)
  const [excluded,exclude]=useState(new Set<string>())
  const [placement,place]=useState<Placement>('cursor')
  const [sequence,align]=useState(false)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const result=useMemo(()=>{
    try { return {plan:arrange(stage,items.filter(i=>!excluded.has(i.id)),placement,sequence)} }
    catch(e){return {reason:e instanceof Error?e.message:'Review the selected files.'}}
  },[stage,items,excluded,placement,sequence])
  const skipped=items.filter(i=>!i.source).length
  const count=items.length-excluded.size-skipped
  function move(index:number,delta:number){
    const next=items.slice()
    next.splice(index+delta,0,...next.splice(index,1))
    reorder(next)
  }
  async function accept(){
    if(!result.plan||busy) return
    wait(true)
    warn('')
    try {await submit(stage,result.plan)}
    catch(e){warn(e instanceof Error?e.message:'The project could not be saved. No tracks added.')}
    finally{wait(false)}
  }
  return <fieldset disabled={busy} data-saving={busy} className="grid min-w-0 gap-2 text-sm">
    <p>One track per file. Undo removes the whole import.</p>
    <label>Start at
      <select className="mt-1 h-11 w-full rounded bg-zinc-950 px-2" value={placement}
        onChange={e=>place(e.target.value as Placement)}>
        <option value="cursor">Playhead · {clock(stage.position)}</option><option value="start">Project start</option>
        <option value="end">End of arrangement</option>
      </select>
    </label>
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" className="size-5" checked={sequence} onChange={e=>align(e.target.checked)}/>
      Place one after another
    </label>
    <ol>
      {items.map((item,i)=>{
        const label=item.file+' · '+(i+1)
        const checked=!excluded.has(item.id)&&!!item.source
        const duplicate=items.some(other=>other!==item&&other.file.toLowerCase()===item.file.toLowerCase())
        return <li key={item.id} className="flex flex-wrap items-center gap-1 border-t border-zinc-700 py-1">
          <label className="flex min-h-11 min-w-0 grow basis-36 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0" aria-label={'Include '+label} checked={checked}
              disabled={!item.source} onChange={()=>{
                const next=new Set(excluded)
                if(checked) next.add(item.id)
                else next.delete(item.id)
                exclude(next)
              }}/>
            <span className="min-w-0 break-words">{i+1}. {item.file}
              {duplicate&&<span className="block text-amber-200">Repeated name</span>}
              {item.source?<small className="block text-zinc-300">{clock(framesOf(item.source))} · {channelsOf(item.source)===1?'Mono':'Stereo'}</small>:
                <span className="block text-amber-200">Skipped · {item.error}</span>}
            </span>
          </label>
          <div className="flex">
            <button className="tool" disabled={!i} aria-label={'Move up '+label} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
            <button className="tool" disabled={i===items.length-1} aria-label={'Move down '+label} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
          </div>
        </li>
      })}
    </ol>
    <div role="status">
      <p>{count} included · {excluded.size} excluded · {skipped} skipped</p>
      {result.plan&&<p>Project audio · {mib(storageBytes(result.plan.snapshot.media))} of {stage.budget===1024**3?'1 GiB':mib(stage.budget)} at 48 kHz</p>}
      {tempoReview&&<p>{skipped?'Review the tempo after import. Automatic tempo changes are paused for incomplete imports.':'Studio will check the imported tempo.'}</p>}
    </div>
    {(error||result.reason)&&<p role="alert" className="text-amber-200">{error||result.reason}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="action primary grow" disabled={!result.plan} onClick={()=>void accept()}>Import selected tracks</button>
      <button className="action secondary" onClick={cancel}>Cancel</button>
    </div>
  </fieldset>
}

import {useEffect,useState} from 'react'
import type {Snapshot} from './library'
import {balance,planBalance,type Trim} from './mixBalance'
import type {Session} from './session'

const db=(v:number)=>(20*Math.log10(v)).toFixed(1)+' dB'
export function Balance({state,commit}:{state:Snapshot;commit:(doc:Session)=>Promise<void>}){
  const [trims,set]=useState<Trim[]>()
  const [selected,pick]=useState<string[]>([])
  const [error,warn]=useState('')
  const [busy,save]=useState(false)
  useEffect(()=>{
    const ctrl=new AbortController()
    void planBalance(state,ctrl.signal).then(rows=>{
      if(!ctrl.signal.aborted){set(rows);pick(rows.map(r=>r.id))}
    }).catch(e=>{if(!ctrl.signal.aborted)warn(e.message)})
    return ()=>ctrl.abort()
  },[state])
  async function apply(){
    if(!trims) return
    save(true)
    try{await commit(balance(state.doc,trims.filter(t=>selected.includes(t.id))))}
    catch(e){warn(e instanceof Error?e.message:'Could not update the mix.')}
    finally{save(false)}
  }
  return <fieldset data-saving={busy} disabled={busy} className="grid gap-3 text-sm">
    <p>Reduce loud tracks toward −20 dB RMS and −6 dB peak. Estimates sample up to eight seconds per track. Check the final master for clipping.</p>
    <p className="text-neutral-400">Skips muted, automated, layered, routed, processed and desktop channels. Quiet tracks stay unchanged.</p>
    {error && <p role="alert" className="text-amber-300">{error}</p>}
    {!trims&&!error&&<p role="status">Measuring tracks…</p>}
    {trims?.length===0&&<p>No level reductions suggested.</p>}
    {trims?.map(t=><label key={t.id} className="flex min-h-12 items-center gap-3 border-b border-neutral-700 py-2">
      <input type="checkbox" checked={selected.includes(t.id)} onChange={e=>pick(e.target.checked?[...selected,t.id]:selected.filter(id=>id!==t.id))}/>
      <span className="min-w-0 break-all">{t.name} · {db(t.before)} → {db(t.gain)}
        <span className="block text-xs text-neutral-400">Input RMS {db(t.rms)} · peak {db(t.peak)}</span></span>
    </label>)}
    <button className="action primary" disabled={!selected.length} onClick={()=>void apply()}>Apply selected levels</button>
    <p>Undo restores all changed faders in one step.</p>
  </fieldset>
}

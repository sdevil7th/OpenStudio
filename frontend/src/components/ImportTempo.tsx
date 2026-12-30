import {useRef,useState} from 'react'
import {tapTempo} from '../utils/tempoInput'
import {decideTempo, storePolicy, tempoPolicy, type PulseEvidence, type TempoPolicy} from '../utils/importTempo'

export function ImportTempoPreference() {
  const [policy,set]=useState(tempoPolicy)
  const [error,report]=useState(false)
  return <label className="flex flex-wrap items-center justify-between gap-2 text-xs">
    First audio import on this device
    <select aria-label="First audio tempo" className="min-h-11 rounded border border-neutral-700 bg-neutral-900 px-2 text-neutral-100"
      value={policy} onChange={e=>{
        const value=e.currentTarget.value as TempoPolicy
        if(storePolicy(value)) {set(value);report(false)} else report(true)
      }}>
      <option value="ask">Detect and ask</option><option value="auto">Auto if clear</option><option value="off">Keep project BPM</option>
    </select>
    {error&&<span role="alert">Could not save this device preference.</span>}
  </label>
}

export interface TempoReview { sources:PulseEvidence[]; completed:number; total:number; done:boolean; applied?:number; incomplete?:boolean }
interface Props {
  review:TempoReview
  accept:(bpm:number)=>void
  dismiss:()=>void
  listen:(id:string)=>void
  tap:(bpm:number)=>void
  undo:()=>void
  disabled:boolean
}
// Keep both targets in place while averaging. Only Use modifies the project.
function TapReview({tap,disabled}:Pick<Props,'tap'|'disabled'>){
  const times=useRef<number[]>([])
  const [value,setValue]=useState<number>()
  return <div className="flex gap-1">
    <button className="min-h-11 rounded px-3 text-sky-300 hover:bg-neutral-700"
      disabled={disabled} onClick={()=>{
        const next=tapTempo(times.current,performance.now())
        if(next!==undefined||times.current.length===1)setValue(next)
      }}>Tap beat</button>
    <button className="min-h-11 w-24 rounded bg-sky-900 tabular-nums disabled:bg-neutral-800"
      disabled={disabled||value===undefined} onClick={()=>{if(value!==undefined)tap(value)}}>
      {value===undefined?'Tap twice':'Use '+value}
    </button>
  </div>
}

export function ImportTempoNotice({review,accept,dismiss,listen,tap,undo,disabled}:Props) {
  const [details,expand]=useState(false)
  const [id,choose]=useState('')
  const decision=decideTempo(review.sources,id)
  const lead=decision?.lead
  const buttons='min-h-7 pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-2 rounded hover:bg-neutral-700 disabled:opacity-50'
  return <section aria-label="Imported tempo" className="shrink-0 max-h-[32dvh] overflow-auto border-t border-sky-900 bg-neutral-900 px-2 text-xs text-neutral-100">
    <div className="flex flex-wrap items-center justify-center gap-1">
      <span role="status">{review.applied ? 'Detected '+review.applied+' BPM' : !review.done?
        'Finding tempo · '+review.completed+' / '+review.total : decision?
          decision.reason+' · '+decision.bpm+' BPM':'No clear beat'}{review.incomplete?' · Some clips could not be analyzed':''}</span>
      {!decision&&review.done&&<TapReview tap={tap} disabled={disabled}/>}
      {decision&&review.done&&<button className={buttons+' text-sky-300'} disabled={disabled} aria-expanded={details}
        onClick={()=>expand(!details)}>{details?'Less':'Review'}</button>}
      {review.applied&&<button className={buttons} disabled={disabled} onClick={undo}>Undo</button>}
      <button className={buttons} disabled={disabled} onClick={dismiss}>{review.applied?'Done':review.done?'Keep tempo':'Cancel'}</button>
    </div>
    {details&&decision&&lead&&<div className="flex flex-wrap items-center justify-center gap-1 pb-1">
      <select aria-label="Rhythm track" value={lead.id} onChange={e=>choose(e.target.value)}
        className="max-w-full rounded bg-neutral-800 p-1 pointer-coarse:min-h-11">
        {review.sources.map(s=><option key={s.id} value={s.id}>{s.name} · {s.bpm} BPM</option>)}
      </select>
      <button className={buttons+' text-sky-300'} disabled={disabled} onClick={()=>listen(lead.id)}>Listen with click</button>
      <div className="flex basis-full flex-wrap justify-center gap-1">
      {decision.options.map(b=><button key={b} disabled={disabled||review.applied===b}
        className={buttons+' bg-sky-900'} onClick={()=>accept(b)}>Use {b}</button>)}
      </div>
    </div>}
  </section>
}

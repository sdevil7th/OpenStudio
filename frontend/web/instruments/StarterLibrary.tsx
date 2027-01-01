import {useEffect,useMemo,useRef,useState} from 'react'
import {starterMatches} from '../../src/data/starterContent'
import {planStarter,starterEntries} from './sessionStarters'
import {renderSequence} from './renderSequence'
import type {ArrangementContext} from './arrange'
import {LoopLibrary} from './LoopLibrary'

export function StarterLibrary({context}:{context:ArrangementContext}) {
  const [loops,showLoops]=useState(false)
  const [query,search]=useState('')
  const [id,choose]=useState(starterEntries[0].id)
  const [progress,status]=useState('')
  const [saving,save]=useState(false)
  const [error,warn]=useState('')
  const job=useRef<AbortController|null>(null)
  useEffect(()=>()=>job.current?.abort(),[])
  const matches=starterEntries.filter(e=>starterMatches(e,query))
  const entry=matches.find(e=>e.id===id)??matches[0]
  const {plan,issue}=useMemo(()=>{
    if(!entry)return {}
    try{return {plan:planStarter(context,entry)}}
    catch(e){return {issue:e instanceof Error?e.message:'Cannot prepare this starter.'}}
  },[entry,context])
  async function insert(){
    if(!plan||job.current)return
    const controller=job.current=new AbortController()
    const {signal}=controller
    status('Rendering instruments…')
    warn('')
    try{
      const result=await renderSequence(context,plan,signal,(n,total)=>status('Rendering part '+n+' of '+total))
      signal.throwIfAborted()
      save(true)
      status('Saving tracks…')
      await context.commit(result.snapshot,result.selected)
    }catch(e){
      if(!signal.aborted)warn(e instanceof Error?e.message:'Could not insert this starter.')
    }finally{
      job.current=null
      status('')
      save(false)
    }
  }
  if(loops) return <LoopLibrary context={context} back={()=>showLoops(false)}/>
  return <div className="grid min-w-0 gap-3 text-sm" data-saving={saving}>
    <button className="action secondary" disabled={!!progress} onClick={()=>showLoops(true)}>Combine my loops</button>
    <input aria-label="Search starter content" type="search" placeholder="Find a sound or session"
      className="h-11 min-w-0 rounded bg-neutral-950 px-2" value={query} maxLength={80} disabled={!!progress}
      onChange={e=>{search(e.target.value);warn('')}}/>
    {!entry?<p>No matching sounds or sessions.</p>:<>
      <select aria-label="Starter content" className="choice min-w-0" disabled={!!progress} value={entry.id}
        onChange={e=>{choose(e.target.value);warn('')}}>
        {(['session','sound'] as const).map(kind=>
          <optgroup key={kind} label={kind==='session'?'Starter sessions':'Single sounds with MIDI'}>
            {matches.filter(e=>e.kind===kind).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
          </optgroup>)}
      </select>
      <p>{entry.description}</p>
      {plan&&<>
        <strong>{entry.key} · {entry.bars} bars · {plan.tempo} BPM</strong>
        <p>{plan.lanes.map(l=>l.name).join(' · ')}</p>
        <p>Insert at the playhead as editable tracks. Each part uses the portable sound engine and rounds notes to sixteenths. {plan.tempo!==entry.tempo&&'The project tempo replaces the starter’s '+entry.tempo+' BPM.'}</p>
        <button className="action primary" disabled={!!progress} onClick={()=>void insert()}>
          {entry.kind==='session'?'Insert starter session':'Insert starter sound'}
        </button>
      </>}
    </>}
    {progress&&<p role="status">{progress}</p>}
    {progress&&!saving&&<button className="action secondary" onClick={()=>job.current?.abort()}>Cancel render</button>}
    {(issue||error)&&<p role="alert">{issue||error}</p>}
    <p className="text-xs text-neutral-400">OpenStudio original MIDI and starting sounds · CC0 1.0</p>
  </div>
}

import {useEffect,useId,useMemo,useRef,useState} from 'react'
import type {Snapshot} from './library'
import {planPatternJoin} from './shell/joinPatterns'

export function JoinPatterns({state,selected,busy,commit}:{
  state:Snapshot;selected:ReadonlySet<string>;busy:boolean;commit(next:Snapshot,id:string):Promise<void>
}){
  const description=useId()
  const pending=useRef(false)
  const [error,warn]=useState('')
  const {doc,media}=state
  // Studio memoizes its ID set. Only recompute when an edit or selection
  // changes, and keep waveform assembly outside this preflight.
  const attempt=useMemo(()=>{
    if(!doc.tracks.some(t=>t.clips.some(c=>c.pattern&&selected.has(c.id))))return
    try{return {plan:planPatternJoin({doc,media},selected)}}
    catch(e){return {reason:e instanceof Error?e.message:'Check the selected MIDI clips.'}}
  },[doc,media,selected])
  useEffect(()=>warn(''),[attempt])
  if(!attempt)return null
  const {plan,reason}=attempt
  async function join(){
    if(!plan||busy||pending.current)return
    pending.current=true
    warn('')
    try{
      const {next,id}=plan.finish()
      await commit(next,id)
    }catch(e){warn(e instanceof Error?e.message:'Could not join these clips.')}
    finally{pending.current=false}
  }
  return <>
    <button type="button" className="choice" disabled={busy||!plan} aria-describedby={description}
      onClick={()=>void join()}>Join selected MIDI clips</button>
    <p className="mb-2 break-words text-xs leading-5 text-neutral-300" id={description}>
      {plan?<>Combine {plan.count} clips into “{plan.name}” · {plan.steps} steps. Keeps the current audio. Editing notes later renders the whole pattern again.</>:reason}
    </p>
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
  </>
}

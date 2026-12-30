import {useEffect,useRef,useState} from 'react'
import type {Host} from '../host'
import {cleanup} from './transport'
import {bundle,routes,type Hardware} from './routing'
import type {Output} from './ports'
import {createChannelInspector} from './score'
import {disconnected,type OutputDraft} from './routeDraft'
import type {Session} from '../session'

// Physical connections are opt-in and never part of a project or undo state.
export function useHardware(host:Host,doc:Session,report:(message:string)=>void){
  const [hardware,set]=useState<Hardware>()
  const active=useRef<Hardware|undefined>(undefined)
  const [inspect]=useState(createChannelInspector)
  const used=useRef(new Map<Output,ReturnType<typeof inspect>>())
  const [drafts,remember]=useState<OutputDraft[]>([])
  const project=useRef(doc.id)
  function replace(value?:Hardware,consumed?:OutputDraft){
    if(consumed && (active.current!==hardware || !value || !drafts.includes(consumed) || consumed.project!==doc.id))
      throw Error('The output draft expired. Check Hardware routing again.')
    const next=new Map(routes(value).map(r=>[r.port,inspect(doc,r)]))
    for(const {port} of routes(active.current)) if(!next.has(port)) port.close()
    project.current=doc.id
    if(!value)remember([])
    else if(consumed)remember(previous=>previous.filter(d=>d!==consumed))
    active.current=value
    used.current=next
    set(value)
  }
  function lost(output:Output){
    const hw=active.current
    const removed=routes(hw).find(r=>r.port===output)
    if(!hw || !removed) return
    const warning='MIDI output disconnected. Reconnect in Hardware routing.'
    host.stop(warning)
    // The original connection callback can outlive track edits. Keep the
    // surviving ports' latest validated assignments without re-reading doc.
    if(!document.hidden){
      const id=project.current
      remember(previous=>disconnected(previous,id,removed))
    }
    used.current.delete(output)
    const next=bundle(hw,routes(hw).filter(r=>r.port!==output))
    output.close()
    active.current=next
    set(next)
    report(warning)
  }
  function panic(){
    const outputs=routes(active.current)
    if(!outputs.length) return
    host.stop('MIDI panic. Transport stopped.')
    let ok=true
    for(const r of outputs){
      const allocation=used.current.get(r.port)
      if(!cleanup(r.port,allocation?.used??[],r.clock==='transport',true,[],allocation?.expression))ok=false
    }
    report(ok?'MIDI panic sent to assigned channels.':'MIDI reset failed. Check the instrument.')
  }
  useEffect(()=>{
    const value=active.current
    if(!value?.midi) return
    const keep=routes(value).filter(r=>{
      try{used.current.set(r.port,inspect(doc,r));return true}catch{return false}
    })
    if(keep.length!==routes(value).length){
      replace(bundle(value,keep))
      report('Instrument assignments changed. MIDI output disconnected. Check Hardware routing.')
    }
  },[doc])
  useEffect(()=>{
    const leave=()=>{
      if(!active.current) {remember([]);return}
      host.stop('Hardware disconnected when Studio left the foreground.')
      replace()
      report('Hardware routes cleared. Reconnect in Hardware routing.')
    }
    const hidden=()=>{if(document.hidden) leave()}
    const removed=()=>{
      const hw=active.current
      if(!hw?.audio) return
      host.stop('Playback outputs changed. Check Hardware routing.')
      const next=bundle({...hw,audio:undefined},routes(hw))
      active.current=next
      set(next)
      report('Audio pairs cleared. Recheck the interface in Hardware routing.')
    }
    window.addEventListener('pagehide',leave)
    document.addEventListener('visibilitychange',hidden)
    navigator.mediaDevices?.addEventListener('devicechange',removed)
    return ()=>{
      window.removeEventListener('pagehide',leave)
      document.removeEventListener('visibilitychange',hidden)
      navigator.mediaDevices?.removeEventListener('devicechange',removed)
      host.stop()
      for(const {port} of routes(active.current)) port.close()
      active.current=undefined
    }
  },[host])
  return {hardware,drafts,replace,lost,panic}
}

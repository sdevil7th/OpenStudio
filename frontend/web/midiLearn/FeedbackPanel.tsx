import {useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {discover,type Candidate} from '../hardware/ports'
import {Surface} from './feedback'

export function FeedbackPanel({surface,values,paused}:{surface:RefObject<Surface|undefined>;values:Map<number,number>;paused:boolean}){
  const owner=useRef<AbortController|undefined>(undefined)
  const current=useRef<Map<number,number>|undefined>(undefined)
  const [ports,list]=useState<Candidate[]>([])
  const [port,choose]=useState(-1)
  const [busy,wait]=useState(false)
  const [name,connected]=useState('')
  const [message,report]=useState('')
  function stop(reason=''){
    owner.current?.abort()
    owner.current=undefined
    surface.current=undefined
    list([]);choose(-1);connected('');wait(false);report(reason)
  }
  useLayoutEffect(()=>{current.current=paused?undefined:values},[paused,values])
  useLayoutEffect(()=>{
    if(!name) return
    const id=setInterval(()=>{
      if(document.hidden || !current.current) return
      try{surface.current?.flush(current.current,performance.now())}
      catch{stop('Feedback interrupted. Check the output.')}
    },50)
    return ()=>clearInterval(id)
  },[name])
  useLayoutEffect(()=>()=>{
    owner.current?.abort()
    surface.current=undefined
  },[])
  async function find(){
    stop()
    const token=owner.current=new AbortController()
    wait(true)
    try{
      const options=await discover(token.signal,true)
      if(token.signal.aborted) return
      if(!options.length) return stop('No controller outputs found.')
      list(options);wait(false)
    }catch(e){
      if(!token.signal.aborted) stop(e instanceof Error && e.message==='Disconnect the current MIDI output first.'
        ?'Disconnect MIDI in Hardware routing first.':'Feedback output unavailable. Check permissions.')
    }
  }
  async function connect(){
    const token=owner.current
    if(!token || !ports[port]) return
    wait(true)
    try{
      const output=await ports[port].connect(token.signal,()=>stop('Feedback output disconnected.'))
      if(token.signal.aborted){output.close();return}
      surface.current=new Surface(output)
      connected(output.name);wait(false)
    }catch{if(!token.signal.aborted) stop('Feedback connection failed. Check the device.')}
  }
  if(!values.size && !name && !ports.length && !busy && !message) return null
  return <div className="my-2 space-y-2 border-t border-neutral-700 py-2">
    <strong>Fader feedback</strong>
    <p>Use a dedicated controller output. {values.size} {values.size===1?'absolute control':'absolute controls'} mapped. Sending positions can move motorized faders. Keep them clear and disable MIDI thru.</p>
    {name?<p className="break-all text-sky-300">{name}{paused?' · paused':''}</p>:!ports.length?
      <button className="text-choice" disabled={busy||paused} onClick={()=>void find()}>Find feedback outputs</button>:<>
      <label className="group-destination">Feedback output
        <select aria-label="Feedback output" disabled={busy} value={port} onChange={e=>choose(+e.target.value)}>
          <option value={-1}>Choose controller</option>
          {ports.map((p,i)=><option value={i} key={i}>{p.name}</option>)}
        </select>
      </label>
      <button className="text-choice" disabled={busy||paused||port<0||!values.size} onClick={()=>void connect()}>Send fader positions</button>
    </>}
    {(name || busy || !!ports.length)&&<button className="text-choice" onClick={()=>stop()}>{name?'Disconnect feedback':'Cancel feedback'}</button>}
    {message&&<p role="alert">{message}</p>}
  </div>
}

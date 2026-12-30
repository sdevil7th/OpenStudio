import { useEffect, useRef, useState } from 'react'
import { inputSupported, requestInputs, type ControllerPort } from '../instruments/controllerInput'
import type { PortList } from '../instruments/androidMidi'
import { awaitRoute } from '../live/output'
import { discover, midiAvailable, type Candidate } from './ports'
import { initialPatch, openThru, validPatch, type Patch } from './thru'

interface Lease {token:AbortController;description:string}
export function useThru(id:string,running:boolean,report:(s:string)=>void) {
  const active=useRef<Lease|undefined>(undefined)
  const [description,display]=useState('')
  function stop() {
    const lease=active.current
    active.current=undefined
    lease?.token.abort()
    display('')
  }
  useEffect(()=>{
    const hide=()=>{if (document.hidden) stop()}
    stop()
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',stop)
    return ()=>{
      active.current?.token.abort()
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',stop)
    }
  },[id])
  useEffect(()=>{if (!running && active.current) stop()},[running])
  return {description,stop,activate(lease:Lease){
    if (lease.token.signal.aborted || document.hidden) {lease.token.abort();return}
    active.current=lease
    display(lease.description)
  },lost(token:AbortController,message:string) {
    if (active.current?.token===token) { stop();report(message) }
  }}
}

export type ThruControl=ReturnType<typeof useThru>
interface Choices {access:PortList;inputs:ControllerPort[];outputs:Candidate[]}
const field='action block w-full min-w-0'
const range=(start:number,end:number)=>Array.from({length:end-start+1},(_,i)=>i+start)
export function ThruPanel({control,follow}:{control:ThruControl;follow:boolean}) {
  const [choices,set]=useState<Choices>()
  const [input,from]=useState(0), [output,to]=useState(0)
  const [patch,change]=useState(initialPatch)
  const [busy,wait]=useState(false),[message,report]=useState('')
  const scan=useRef<AbortController|undefined>(undefined)
  const opening=useRef<AbortController|undefined>(undefined)
  function clear() {
    opening.current?.abort()
    scan.current?.abort()
    set(undefined)
    wait(false)
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden) clear()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',clear)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',clear)
      opening.current?.abort()
      scan.current?.abort()
    }
  },[])
  async function find() {
    clear()
    const token=scan.current=new AbortController()
    wait(true);report('')
    try {
      const access=await awaitRoute(requestInputs(token.signal),token.signal)
      const inputs=[...access.inputs.values()].filter(p=>p.state==='connected')
      const outputs=await discover(token.signal)
      token.signal.throwIfAborted()
      if (!inputs.length || !outputs.length) throw Error('Connect a MIDI input and an unused output.')
      set({access,inputs,outputs});from(0);to(0);wait(false)
    } catch(e) {
      if (token.signal.aborted) return
      clear()
      report(e instanceof Error?e.message:'Cannot find MIDI devices.')
    }
  }
  async function start() {
    const devices=scan.current
    if (!devices || !choices || busy) return
    const source=choices.inputs[input], target=choices.outputs[output]
    const token=opening.current=new AbortController()
    wait(true);report('')
    try {
      await openThru(choices.access,source,target,patch,token,msg=>control.lost(token,msg))
      token.signal.throwIfAborted()
      token.signal.addEventListener('abort',()=>devices.abort(),{once:true})
      scan.current=undefined
      opening.current=undefined
      control.activate({token,description:(source.name||'Input')+' · '+patch.input+' → '+target.name+' · '+patch.output})
      wait(false);set(undefined)
    } catch(e) {
      if (devices.signal.aborted) return
      clear()
      report(e instanceof Error?e.message:'Check your MIDI devices.')
    }
  }
  function select(key:Exclude<keyof Patch,'expression'>,label:string,start:number,end:number) {
    return <label className="block min-w-0">{label}
      <select className={field} value={patch[key]} onChange={e=>change({...patch,[key]:+e.target.value})}>
        {range(start,end).map(n=><option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  }
  if (control.description) return <>
    <p className="break-words text-sky-300">{control.description}</p>
    <button className={field} onClick={control.stop}>Stop MIDI thru</button>
  </>
  if (follow) return <p>Turn Follow off and apply routing before connecting MIDI thru.</p>
  if (!inputSupported() || !midiAvailable()) return <p>MIDI input and output access are required for live thru.</p>
  return <>
    <p>Play an external instrument from a different device. Use a dedicated output and disable hardware echo. Thru runs while Studio is visible, until you stop transport or disconnect. It adds no audio to exports.</p>
    {busy?<button className={field} onClick={clear}>Cancel connection</button>:<>
      <button className={field} onClick={()=>void find()}>Find thru devices</button>
      {choices&&<>
        <label className="block">Thru input<select className={field} value={input} onChange={e=>from(+e.target.value)}>
          {choices.inputs.map((p,i)=><option value={i} key={i}>{p.name||'Input '+(i+1)}</option>)}
        </select></label>
        <label className="block">Thru destination<select className={field} value={output} onChange={e=>to(+e.target.value)}>
          {choices.outputs.map((p,i)=><option value={i} key={i}>{p.name}</option>)}
        </select></label>
        <div className="grid grid-cols-2 gap-2">
          {select('input','Input channel',1,16)}{select('output','Destination channel',1,16)}
          {select('low','Lowest key',0,127)}{select('high','Highest key',0,127)}
        </div>
        {select('transpose','Thru transpose · semitones',-24,24)}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={patch.expression}
          onChange={e=>change({...patch,expression:e.target.checked})}/>Bend, pressure, expression and slide</label>
        {!validPatch(patch)&&<p>Lowest key must be at or below highest key.</p>}
        <button className="action primary w-full" disabled={!validPatch(patch)} onClick={()=>void start()}>Start MIDI thru</button>
      </>}
    </>}
    {message&&<p role="alert">{message}</p>}
  </>
}

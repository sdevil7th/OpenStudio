import type { LearnProps } from './MidiLearn'
import { useLayoutEffect, useRef, useState } from 'react'
import { watchInputs, inputFailure, requestInputs, type ControllerPort } from '../instruments/controllerInput'
import type { PortList } from '../instruments/androidMidi'
import { Connected } from './Connected'

export function InputPanel(props:LearnProps) {
  const [ports,list]=useState<ControllerPort[]>()
  const [port,choose]=useState<ControllerPort>()
  const [connected,start]=useState<ControllerPort>()
  const [devices,setDevices]=useState<PortList>()
  const [busy,wait]=useState(false)
  const [error,report]=useState('')
  const activePort=useRef<ControllerPort|undefined>(undefined)
  const lastId=useRef('')
  const access=useRef<AbortController|undefined>(undefined)
  function disconnect(message='') {
    access.current?.abort()
    access.current=undefined
    activePort.current=undefined
    wait(false)
    list(undefined)
    choose(undefined)
    start(undefined)
    setDevices(undefined)
    report(message)
  }
  useLayoutEffect(()=>{
    function hidden(){ if(document.hidden) disconnect('Studio lost focus. Reconnect your controller.') }
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      document.removeEventListener('visibilitychange',hidden)
      access.current?.abort()
    }
  },[])
  async function discover() {
    disconnect()
    wait(true)
    const {signal}=access.current=new AbortController()
    try {
      const midi=await requestInputs(signal)
      if(signal.aborted) return
      setDevices(midi)
      watchInputs(midi,signal,()=>activePort.current,available=>{
        list(available)
        choose(current=>current && available.includes(current) ? current :
          available.find(p=>p.id===lastId.current)??available[0])
      },()=>disconnect('MIDI input disconnected. Reconnect to continue.'))
      wait(false)
    } catch (reason) {
      if(!signal.aborted) disconnect(inputFailure(reason))
    }
  }
  return <>
    {!ports && <>
      <p>Map a fader, knob or pad to a mixer control, Play or Stop. Keep MIDI Learn open while using it. Closing discards unfinished moves.</p>
      <button className="action secondary w-full" disabled={props.transport.busy || busy}
        onClick={()=>void discover()}>{busy?'Requesting access…':'Find MIDI inputs'}</button>
    </>}
    {error && <p role="alert">{error}</p>}
    {ports && <>
      {!port && <p>No MIDI inputs found. Plug in your controller and try again.</p>}
      {port && <label className="group-destination">Input
        <select aria-label="Mixer MIDI input" value={port.id} disabled={!!connected}
          onChange={e=>choose(ports.find(p=>p.id===e.target.value))}>
          {ports.map((p,i)=><option key={p.id} value={p.id}>{i+1} · {p.name||'MIDI input'}</option>)}
        </select>
      </label>}
      <div className="flex flex-wrap gap-2">
        {port && !connected && <button className="action primary grow" disabled={props.transport.busy}
          onClick={()=>{activePort.current=port;lastId.current=port.id;start(port)}}>Connect mixer</button>}
        <button className="action secondary grow" onClick={()=>disconnect()}>
          {connected?'Disconnect mixer':'Cancel'}</button>
      </div>
      {devices && port && connected===port && <Connected {...props} access={devices} port={port} disconnect={disconnect}/>}
    </>}
  </>
}

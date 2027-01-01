import { useLayoutEffect, useRef, useState } from 'react'
import {useOnLeave} from '../live/useOnLeave'
import { flushSync } from 'react-dom'
import { Cable } from 'lucide-react'
import { triggerMessage, type Kit } from './kit'
import { type Voice } from './pattern'
import type { StudioInput } from './studioLive'
import { connectController } from '../hardware/clockPort'
import type { PortList } from './androidMidi'
import { watchInputs, inputFailure, noteOn, NoteLimit, performanceMessage, requestInputs, inputSupported, type ControllerPort } from './controllerInput'
import './Controller.css'

interface Props {
  voice: Voice
  kit?:Kit
  starter?:string
  disabled: boolean
  enter: boolean
  allMembers?:boolean
  sampler?:boolean
  capture?(data:Uint8Array|null,time:number):void
  monitor?: StudioInput
  note(pitch: number, velocity: number, monitored?:boolean): void
  onActive(connected: boolean): void
  prepare(signal:AbortSignal): Promise<void>
}

export function Controller(props: Props) {
  const [ports, list] = useState<ControllerPort[]>()
  const [port, select] = useState<ControllerPort>()
  const [channel, choose] = useState(0)
  const [busy, wait] = useState(false)
  const [active, show] = useState(false)
  const [error, report] = useState('')
  const latest = useRef(props)
  const session = useRef<AbortController | null>(null)
  const supported = inputSupported()
  const devices=useRef<PortList|undefined>(undefined)
  const activePort=useRef<ControllerPort|undefined>(undefined)
  const lastId=useRef('')

  function disconnect(message = '') {
    session.current?.abort()
    session.current = null
    activePort.current=undefined
    devices.current=undefined
    latest.current.onActive(false)
    list(undefined)
    select(undefined)
    choose(0)
    show(false)
    wait(false)
    report(message)
  }

  useLayoutEffect(() => { latest.current = props })
  useOnLeave(()=>{
    if(session.current)disconnect('Input disconnected while Studio was in the background.')
  })
  useLayoutEffect(()=>()=>session.current?.abort(),[])

  async function find() {
    const owner = session.current = new AbortController()
    const { signal } = owner
    wait(true)
    report('')
    try {
      const access = await requestInputs(signal)
      if (signal.aborted) return
      devices.current=access
      watchInputs(access,signal,()=>activePort.current,current=>{
        list(current)
        select(value=>value && current.includes(value)?value:current.find(p=>p.id===lastId.current)??current[0])
      },()=>disconnect('MIDI input disconnected.'))
      wait(false)
    } catch (reason) {
      if (!signal.aborted) disconnect(inputFailure(reason))
    }
  }

  async function connect() {
    const signal = session.current?.signal
    const access=devices.current
    if (!signal || !port || busy || !access) return
    wait(true)
    activePort.current=port
    lastId.current=port.id
    const limit = new NoteLimit()
    const changed = () => {
      if (port.state === 'disconnected' && !signal.aborted) disconnect('MIDI input disconnected.')
    }
    port.addEventListener('statechange', changed)
    signal.addEventListener('abort', () => port.removeEventListener('statechange', changed), { once: true })
    let preparing=true
    try {
      await props.prepare(signal)
      preparing=false
      signal.throwIfAborted()
      await connectController(access,port, signal, (data,time) => {
        const current = latest.current
        // Device-wide. Even a paused or channel-filtered input can have
        // sustained sampler voices or an unfinished take.
        if (data?.length===1 && data[0]===0xff) {
          disconnect('MIDI system reset received. Reconnect the input to continue.')
          return
        }
        if (current.disabled || document.hidden) return
        data=performanceMessage(data)
        if (current.voice==='drums') data=triggerMessage(data,current.kit)
        const event = noteOn(data, current.voice, current.allMembers?0:channel,current.starter)
        const now=performance.now()
        const sampleAttack = current.sampler && data?.length===3 && (data[0]&240)===0x90 && data[2]>0 &&
          (!channel || (data[0]&15)+1===channel)
        if ((event || sampleAttack) && !limit.accept(now)) {
          disconnect('More than 32 notes per second. Check controller routing before reconnecting.')
          return
        }
        if (current.capture && data && (data.length===3 || data.length===2 && data[0]>>4===13) && (current.allMembers || !channel || (data[0]&15)+1===channel)) {
          current.capture(data,time)
          return
        }
        const monitored=!!data && (!channel || (data[0]&15)+1===channel) &&
          current.monitor?.send(data,time,!!event)
        if (!event) return
        // Commit the cursor and undo snapshot before another note can arrive.
        const play = () => current.note(event.pitch, event.velocity,monitored)
        if (current.enter) flushSync(play)
        else play()
      },()=>disconnect('MIDI input disconnected.'))
      if (signal.aborted) return
      wait(false)
      show(true)
      latest.current.onActive(true)
    } catch (reason) {
      if (!signal.aborted) disconnect(preparing && props.sampler && reason instanceof Error ? reason.message : inputFailure(reason))
    }
  }

  const field=props.sampler?'choice min-w-0':undefined
  return <section className="os-controller" aria-label="MIDI controller">
    <h3><Cable size={16}/>Controller input</h3>
    {!supported ? <p>Web MIDI is unavailable here. Use the on-screen keys or import a MIDI file.</p> : <>
      {!ports && !busy && <>
        <p>Allow local access to list controllers. Studio listens only after you connect an input.</p>
        <button className="choice" onClick={() => void find()}>Find MIDI inputs</button>
      </>}
      {ports && !active && (port ? <div className="os-controller-ports">
        <label>Input
          <select className={field} aria-label="MIDI input" disabled={busy} value={ports.indexOf(port)}
            onChange={e => select(ports[Number(e.target.value)])}>
            {ports.map((p, i) => <option key={i} value={i}>{i + 1}. {p.name || 'MIDI input'}</option>)}
          </select>
        </label>
        <label>Channel
          <select className={field} aria-label="MIDI channel" value={channel} disabled={busy} onChange={e => choose(Number(e.target.value))}>
            <option value={0}>All</option>
            {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </label>
      </div> : <p role="status">No MIDI inputs found. Connect a controller, then cancel and search again.</p>)}
      {active && <>
        <p role="status">{port?.name || 'MIDI input'} · {channel ? 'Channel ' + channel : 'All channels'}</p>
        {props.sampler ? <p>Play any mapped note and velocity. Pedal holds released notes. Hiding Studio disconnects the input.</p> :
        <p>Close MIDI to {props.enter ? 'enter one step per note' : 'audition notes'}. Use Step input to switch modes.
          {' '}{props.starter==='Acoustic kit' ? 'Play notes 35–81, or use 22 and 26 for hi-hat edges.' : props.voice === 'drums' ? 'Set the input notes in Drum kit → Pieces.' : 'Play C1–B6.'} Hiding Studio disconnects the input.</p>}
      </>}
      {busy && <p role="status">{ports ? 'Connecting…' : 'Waiting for access…'}</p>}
      {(ports || busy) && <div className="os-controller-actions flex-wrap">
        <button className={props.sampler?'action secondary min-h-11':undefined} onClick={() => disconnect()}>{active ? 'Disconnect' : 'Cancel'}</button>
        {port && !active && <button className={props.sampler?'action primary min-h-11':'primary'} disabled={busy} onClick={() => void connect()}>Connect input</button>}
      </div>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>
}

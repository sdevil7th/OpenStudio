import { useEffect, useRef, useState } from 'react'
import { requestInputs } from '../instruments/controllerInput'
import {quarterFrames} from './timecode'
import { connectClock } from './clockPort'
import { awaitRoute } from '../live/output'
import { frameAt, QUARTER, tempoMap } from '../metronome/tempoMap'
import { clock, end, type Session } from '../session'

// SPP counts six MIDI clocks per unit irrespective of meter. Resolve once
// before arming transport so a running take never jumps across source pages.
export function locateFrame(doc:Session,bytes:Uint8Array|null) {
  if (!bytes || bytes.length!==3 || bytes[0]!==242 || bytes[1]>127 || bytes[2]>127) return
  const position=bytes[1]+128*bytes[2]
  const frame=frameAt(tempoMap(doc.tempo??120,doc.tempoMarkers),position*(QUARTER/4))
  if (frame>=end(doc)) throw Error('Song position is past the available audio.')
  return {frame,position}
}

export function Locate({doc,id,seek}:{doc:Session;id:string;seek?:(frame:number)=>void}) {
  const owner=useRef<AbortController|undefined>(undefined)
  const [status,show]=useState('')
  const [active,arm]=useState(false)
  function stop(message:string) {
    owner.current?.abort()
    owner.current=undefined
    arm(false)
    show(message)
  }
  useEffect(()=>{
    const leave=()=>stop('')
    const hide=()=>{if(document.hidden) leave()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',leave)
    return ()=>{
      owner.current?.abort()
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',leave)
    }
  },[])
  const [mtc,setMtc]=useState(false)
  async function receive() {
    if (!seek || owner.current) return
    const token=owner.current=new AbortController(),signal=token.signal
    arm(true);show('Opening sequencer…')
    const timestamp=quarterFrames()
    const wall=Date.now(),start=performance.now()
    const expire=()=>{
      if(owner.current===token)stop(mtc?'No complete forward timecode received in 30 seconds.':'No song position received in 30 seconds.')
    }
    const timeout=setTimeout(expire,30000)
    signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true})
    try {
      const inputs=await awaitRoute(requestInputs(signal,true),signal)
      signal.throwIfAborted()
      const input=inputs.inputs.get(id)
      if (!input || input.state!=='connected') throw Error('Sequencer unavailable.')
      await connectClock(inputs,input,signal,(bytes,time)=>{
        if (signal.aborted) return
        if (document.hidden) return stop('')
        if (Date.now()-wall>=30000 || performance.now()-start>=30000) return expire()
        try {
          if(mtc){
            const stamp=timestamp(bytes,time)
            if(!stamp)return
            if(stamp.frame>=end(doc))throw Error('Timecode is past the available audio.')
            seek(stamp.frame)
            stop('Cued to '+stamp.label)
            return
          }
          const located=locateFrame(doc,bytes)
          if (!located) return
          seek(located.frame)
          stop('Cued to '+clock(located.frame)+' · position '+located.position)
        } catch(e) { stop(e instanceof Error?e.message:'Check the song position.') }
      },stop)
      if (!signal.aborted) show(mtc?'Run the timecode source forward. Studio will stay stopped.':'Move the stopped sequencer to send its song position.')
    } catch(e) { if (!signal.aborted) stop(e instanceof Error?e.message:'Check the clock input.') }
  }
  return <>
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={mtc} disabled={active} className="size-5"
        onChange={e=>{setMtc(e.target.checked);show('')}}/>Locate by MIDI timecode
    </label>
    <button className="action secondary w-full" disabled={!seek} onClick={()=>active?stop(''):void receive()}>
      {active?'Cancel locate':'Locate from sequencer'}
    </button>
    <p role="status" className="text-xs text-zinc-400">{status || (seek?
      mtc?'Use one forward quarter-frame timestamp from project zero. No playback chase or offset.':
      'Move the playhead once using MIDI Song Position Pointer, then apply routing and arm Continue.':
      'Turn off loop or punch and add audio before locating.')}</p>
  </>
}

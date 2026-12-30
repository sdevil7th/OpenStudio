import {useEffect,useRef,useState} from 'react'
import {connectClock} from './clockPort'
import type {PortList} from '../instruments/androidMidi'
import {inputSupported,requestInputs,type ControllerPort} from '../instruments/controllerInput'
import {clock,type Session} from '../session'
import {ClockRecorder,emptyTake,importClock,meanTempo} from './capture'
import {awaitRoute} from '../live/output'

export function ClockInput({doc,frame,save}:{doc:Session;frame:number;save:(doc:Session)=>Promise<void>}){
  const [ports,list]=useState<ControllerPort[]>([])
  const [port,pick]=useState(0)
  const [stride,group]=useState<1|4>(4)
  const [mode,choose]=useState<'mean'|'map'>('map')
  const [take,review]=useState(emptyTake)
  const [status,show]=useState('')
  const [error,warn]=useState('')
  const [saving,lock]=useState(false)
  const access=useRef<PortList|undefined>(undefined)
  const owner=useRef<AbortController|undefined>(undefined)
  const active=!!status
  function release(){
    owner.current?.abort()
    access.current=undefined
    owner.current=undefined
    list([]);show('')
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden) release()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',release)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',release)
      owner.current?.abort()
    }
  },[])
  function fail(reason:unknown){
    release()
    warn(reason instanceof Error?reason.message:'Check your MIDI input.')
  }
  async function find(){
    release();warn('');show('Finding devices…')
    const token=owner.current=new AbortController()
    try{
      const devices=await awaitRoute(requestInputs(token.signal,true),token.signal)
      if(token.signal.aborted) return
      const candidates=Array.from(devices.inputs.values()).filter(p=>p.state==='connected')
      if(!candidates.length) throw Error('No MIDI inputs found.')
      access.current=devices
      list(candidates);pick(0);show('')
    }catch(e){if(!token.signal.aborted) fail(e)}
  }
  async function start(){
    const input=ports[port],signal=owner.current?.signal
    if(!input||!signal||signal.aborted||!access.current) return
    show('Connecting…');warn('');review(emptyTake())
    const capture=new ClockRecorder(stride)
    let wall=Date.now(),start=performance.now(),limit=30000
    const expire=()=>{
      if(!signal.aborted)fail(Error(limit===30000?'No MIDI clock received in 30 seconds. Reconnect and try again.':
        'Clock stopped. Review any complete intervals.'))
    }
    let timer=setTimeout(expire,limit)
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    try{
      await connectClock(access.current,input,signal,(bytes,time)=>{
        if(signal.aborted || !bytes || bytes.length!==1) return
        if(document.hidden)return release()
        if(Date.now()-wall>=limit || performance.now()-start>=limit)return expire()
        try{
          const update=capture.receive(bytes[0],time)
          if(bytes[0]===248){
            clearTimeout(timer)
            wall=Date.now()
            start=performance.now()
            limit=1500
            timer=setTimeout(expire,limit)
          }
          if(!update) return
          review(update.take)
          if(update.done) release()
          else show('Receiving MIDI clock')
        }catch(e){fail(e)}
      },message=>fail(Error(message)))
      if(!signal.aborted) show('Waiting for clock pulses…')
    }catch(e){if(!signal.aborted) fail(e)}
  }
  let message=''
  let plan:ReturnType<typeof importClock>|undefined
  if(!active&&take.beats){
    try{plan=importClock(doc,frame,take,mode)}catch(e){message=(e as Error).message}
  }
  const field='mt-1 block min-h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2'
  return <div className="space-y-3 text-sm">
    <p className="leading-5 text-zinc-400">Record the beat timing from a drum machine or sequencer. Start the source after arming. The first pulse will line up with {clock(frame)}. Studio records no notes or audio here.</p>
    {!inputSupported()?<p>This device has no MIDI input API.</p>:active?<>
      <p className="text-sky-300">{status}</p>
      <button className="action secondary w-full" onClick={release}>Stop listening</button>
    </>:<fieldset disabled={saving} className="min-w-0 space-y-3">
      <button className="action secondary w-full" onClick={()=>void find()}>Find clock inputs</button>
      {!!ports.length&&<>
        <label className="block">Clock input<select className={field} value={port} onChange={e=>pick(+e.target.value)}>
          {ports.map((p,i)=><option key={i} value={i}>{p.name||'Input '+(i+1)}</option>)}
        </select></label>
        <label className="block">Measure every<select className={field} value={stride} onChange={e=>group(+e.target.value as 1|4)}>
          <option value={4}>4 quarter notes · smoother</option><option value={1}>1 quarter note · detailed</option>
        </select></label>
        <button className="action primary w-full" onClick={()=>void start()}>Listen for clock</button>
      </>}
    </fieldset>}
    {take.beats>0&&<p>{take.beats} quarter notes · {meanTempo(take)} BPM average</p>}
    {!active&&take.beats>0&&<>
      <label className="block">Import timing<select className={field} value={mode} disabled={saving} onChange={e=>choose(e.target.value as 'mean'|'map')}>
        <option value="map">Follow measured changes</option><option value="mean">Use average tempo</option>
      </select></label>
      {plan&&<p>{plan.count} markers · {clock(frame)} – {clock(plan.end)}. The earlier tempo resumes after this passage. Audio stays in place.</p>}
      <button className="action primary w-full" disabled={!plan||saving} onClick={async()=>{
        if(!plan) return
        release();lock(true)
        try{await save(plan.doc)}catch(e){lock(false);fail(e)}
      }}>Apply clock at playhead</button>
    </>}
    {(error||message)&&<p role="alert" className="text-amber-300">{error||message}</p>}
  </div>
}

import {useEffect,useRef,useState} from 'react'
import {inputPin,microphone,releaseInput,type InputRoute} from './input'
import {watchInputStream} from './routeStatus'
import {protectCapture} from '../nativeInput/guard'
import {tunerMeter,reading,type TunerFrame} from './tuning'

export function Tuner({route}:{route:InputRoute}) {
  const [live,setLive]=useState(false)
  const [error,warn]=useState('')
  const [a4,tune]=useState(440)
  const [frame,show]=useState<TunerFrame>()
  const [device,identify]=useState('')
  const active=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>active.current?.abort(),[])
  function stop(reason='') {
    active.current?.abort()
    active.current=undefined
    setLive(false)
    warn(reason)
    show(undefined)
    identify('')
  }
  async function start(){
    if(active.current) return
    const controller=active.current=new AbortController()
    const {signal}=controller
    setLive(true)
    warn('')
    const changed=()=>{if(!signal.aborted) stop('Input changed. Check the selected device and restart the tuner.')}
    // A permission prompt or resume() may never settle. Release an already
    // granted track and retire any later permission result in either case.
    const message='Tuner startup timed out. Check microphone access and try again.'
    const started=performance.now(), wall=Date.now()
    const expired=()=>document.hidden || Math.max(performance.now()-started,Date.now()-wall)>=20000
    const deadline=window.setTimeout(()=>{if(!signal.aborted)stop(message)},20000)
    const clear=()=>clearTimeout(deadline)
    signal.addEventListener('abort',clear,{once:true})
    try{
      if(document.hidden)return stop()
      const context=new AudioContext({sampleRate:48000})
      signal.addEventListener('abort',()=>{void context.close().catch(()=>{})},{once:true})
      const end=()=>{if(document.hidden) stop()}
      document.addEventListener('visibilitychange',end,{signal})
      window.addEventListener('pagehide',()=>stop(),{signal})
      // Request both while the initiating gesture is active. Either may
      // finish first, including a late permission grant after cancellation.
      if(!navigator.mediaDevices?.getUserMedia) throw Error('Microphone unavailable. Use the installed app or a secure HTTPS page.')
      navigator.mediaDevices.addEventListener('devicechange',changed,{signal})
      const input=microphone(signal,route).then(stream=>{
        const release=()=>releaseInput(stream)
        if(signal.aborted) {release();signal.throwIfAborted()}
        signal.addEventListener('abort',release,{once:true})
        const track=stream.getAudioTracks()[0]
        const lease=watchInputStream(stream,track,changed)
        signal.addEventListener('abort',lease.close,{once:true})
        if(!lease.valid()) changed()
        return {stream,track,lease}
      })
      const [{stream,track,lease}]=await Promise.all([input,context.resume()])
      if(signal.aborted) return
      if(expired())return stop(message)
      const unguard=await protectCapture(false,signal,reason=>{if(!signal.aborted) stop(reason)})
      if(signal.aborted){unguard();return}
      signal.addEventListener('abort',unguard,{once:true})
      if(expired())return stop(message)
      if(!lease.valid()||context.state!=='running') return changed()
      identify(track.label||route.deviceLabel||'System input')
      const source=context.createMediaStreamSource(stream)
      const analyser=context.createAnalyser()
      analyser.fftSize=4096
      if(route.mode==='mono') source.connect(analyser)
      else {
        const pair=context.createChannelSplitter(route.patch?.width??2)
        source.connect(pair)
        pair.connect(analyser,inputPin(route)-1)
      }
      // Leave the analyser disconnected from the speakers, monitor and recorder.
      const measure=tunerMeter(context.sampleRate)
      const samples=new Float32Array(analyser.fftSize)
      const timer=setInterval(()=>{
        if(signal.aborted) return
        if(context.state!=='running'||!lease.valid()) return changed()
        analyser.getFloatTimeDomainData(samples)
        const next=measure(samples,performance.now())
        show(prev=>prev&&prev.signal===next.signal&&prev.held===next.held&&prev.hz===next.hz?prev:next)
      },80)
      signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
    } catch(e){
      if(!signal.aborted) stop(e instanceof Error && !(e instanceof DOMException)?e.message:'Microphone unavailable. Check input permissions and try again.')
    } finally {
      clear()
      signal.removeEventListener('abort',clear)
    }
  }
  const value=frame?.hz?reading(frame.hz,a4):undefined
  const prompt=!live?'Ready':!frame?'Waiting for input…':frame.signal==='Quiet'?'Signal too quiet':'Play one sustained note'
  return <div className="grid min-w-0 gap-3 text-sm">
    <p className="min-w-0 break-words text-zinc-300">{device||route.deviceLabel||'System input'} · {route.mode==='mono'?'Mono':'Input '+inputPin(route)}</p>
    <div className="rounded-md border border-neutral-700 bg-neutral-950 p-4 text-center tabular-nums">
      <div aria-live="polite" className="font-semibold">
        <div className="text-4xl">{value?.note??'—'}</div>
        <div className={frame?.held?'text-zinc-400':value?.advice==='In tune'?'text-emerald-400':'text-sky-300'}>{frame?.held?'Last note held':value?.advice??prompt}</div>
      </div>
      <div className="relative my-3 h-3 rounded-full bg-neutral-700">
        <span className="absolute inset-y-0 left-[47%] w-[6%] bg-emerald-500/60"/>
        {value && <span className="absolute -inset-y-1 w-1 -translate-x-1/2 rounded bg-white" style={{left:(value.cents+50)+'%'}}/>}
      </div>
      <div className="flex justify-between text-xs text-neutral-400"><span>−50</span><span>0</span><span>+50</span></div>
      <div className="mt-2">{value?value.hz.toFixed(1)+' Hz · '+(value.cents>0?'+':'')+value.cents+' cents':'— Hz'}</div>
      <div className="mt-1 min-h-5 text-xs text-neutral-300">{frame?.held?'Waiting for a new note':value?
        (frame?.signal==='Clear'?'Clear pitch':'Less stable pitch'):frame?.signal==='Unsteady'?'Unsteady pitch':''}</div>
    </div>
    <label>Reference A4 · {a4} Hz
      <input className="block h-11 w-full" type="range" min="415" max="466" value={a4} onChange={e=>tune(+e.target.value)}/>
    </label>
    <p className="text-neutral-300">Uses {route.mode==='mono'?'the selected microphone':'input '+inputPin(route)} only. No audio is saved, sent or played back.</p>
    {error && <p role="alert" className="text-amber-300">{error}</p>}
    <button className="action primary" onClick={()=>live?stop():void start()}>{live?'Stop listening':'Start listening'}</button>
  </div>
}

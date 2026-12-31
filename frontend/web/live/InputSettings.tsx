import {monitoringOutputWarning} from '../nativeInput/guard'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckInputs } from './CheckInputs'
import { checkPins, InputRouteChanged, type PinLevels } from './checkPins'
import { TakeReadiness } from './TakeReadiness'
import type { TakePlan } from './recordPlan'
import { Headphones } from 'lucide-react'
import { CaptureLibrary } from '../process/CaptureLibrary'
import { savedFile, type LocalAmp } from '../process/ampStorage'
import { checkNam, type NamReport } from './namCheck'
import {controlsAvailable,formatLabel} from './captureFormat'
import { assignPin,patchPins,InputUnavailable,defaultPatch, deviceShift, inputPin, inputName, inputs, resetShift, type InputRoute, type InputMode } from './input'
import { inputInventory, scanDevices } from './inputInventory'
import { awaitRoute, hasOutputPicker, OutputUnavailable, outputSupported, pickOutput, selectedOutput, selectOutput, type OutputChoice } from './output'
import { calibrate, CalibrationRouteChanged, calibrationUnavailable } from './calibration'
import {calibrationRoute, reusableCalibration, type Calibration} from './delays'
import type { RouteStatus } from './routeStatus'
import { NOTE_NAMES, SCALE_DISPLAY_NAMES } from '../../src/utils/pianoRollPitch'
import { scaleMask } from '../pitchClasses'
import { defaultTuning, recallTuning, rememberTuning, responses } from './vocalProfile'
import {readDesktopTuning,type desktopTuning} from './desktopTuning'
import type { Tuning } from './vocal'
import type { VocalTiming } from './vocalBench'
import { probeVoice, tuningLatency } from './vocalCheck'
import type { MonitorSetup } from './monitor'
import { audition, type Passage } from './audition'

function TuningControls({tuning,configure,message,report}:{
  tuning:Tuning;configure(next:Tuning):void;message:string;report(message:string):void
}) {
  const base=scaleMask(tuning.root,tuning.scale)
  const active=tuning.mask??base
  function set(patch:Partial<Tuning>) {
    configure({...tuning,...patch})
    report('')
  }
  function save(forget=false) {
    try {
      rememberTuning(forget?undefined:tuning)
      if(forget) configure(defaultTuning)
      report(forget?'Saved tuning cleared. Using defaults.':'Tuning saved on this device.')
    } catch {
      report('Cannot change saved tuning. Check local storage.')
    }
  }
  return <>
    <div className="flex flex-wrap gap-2">
      <select className="h-11 max-w-full rounded bg-neutral-800 px-2" aria-label="Tuning scale" value={tuning.scale}
        onChange={e=>set({scale:e.target.value,mask:undefined})}>
        {Object.entries(SCALE_DISPLAY_NAMES).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </select>
      {tuning.scale!=='chromatic' && <select aria-label="Tuning root" className="h-11 rounded bg-neutral-800 px-2"
        value={tuning.root} onChange={e=>set({root:+e.target.value,mask:undefined})}>
        {NOTE_NAMES.map((s,i)=><option key={s} value={i}>{s}</option>)}
      </select>}
    </div>
    <label>Correction · {Math.round(tuning.amount*100)}%
      <input className="block h-11 w-full" type="range" min="1" max="100" value={Math.round(tuning.amount*100)}
        onChange={e=>set({amount:+e.target.value/100})}/>
    </label>
    <details>
      <summary className="min-h-11 cursor-pointer py-3">{active===base?'Notes, response and mix':'Custom notes, response and mix'}
        {tuning.responseMs!==undefined && ' · '+tuning.responseMs+' ms'}
        {(tuning.mix??1)!==1 && ' · '+Math.round(tuning.mix!*100)+'% wet'}
      </summary>
      <p className="mb-2 text-xs text-neutral-300">Tap allowed notes in any octave. Keep at least one. Changing the scale or root resets these notes.</p>
      <div className="grid grid-cols-4 gap-1">
        {NOTE_NAMES.map((name,i)=>{
          const bit=1<<i, next=active^bit
          return <button key={name} className="action secondary min-h-11 aria-pressed:bg-sky-800"
            aria-label={'Tune to '+name} aria-pressed={!!(active&bit)} disabled={!next}
            onClick={()=>set({mask:next===base?undefined:next})}>{name}</button>
        })}
      </div>
      <button className="text-choice my-1" disabled={active===base}
        onClick={()=>set({mask:undefined})}>Use scale notes</button>
      <label className="block">Retune response
        <select className="my-1 h-11 w-full rounded bg-neutral-800 px-2" aria-label="Retune response" value={tuning.responseMs??''}
          onChange={e=>set({responseMs:+e.target.value||undefined})}>
          <option value="">Default · about 10 ms</option>
          {responses.map(ms=><option key={ms} value={ms}>{ms} ms</option>)}
        </select>
      </label>
      <label className="block">Tuned mix · {Math.round((tuning.mix??1)*100)}%
        <input className="block h-11 w-full" type="range" min="0" max="100" aria-label="Tuned mix" value={Math.round((tuning.mix??1)*100)}
          onChange={e=>set({mix:+e.target.value/100})}/>
      </label>
      <p className="text-xs text-neutral-300">A shorter response follows notes faster. Mix blends with the unchanged voice at the same delay. The recording stays dry.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="action secondary grow" onClick={()=>save()}>Save tuning here</button>
        <button className="action secondary grow" onClick={()=>save(true)}>Forget and reset</button>
      </div>
      <p className="mt-1 text-xs text-neutral-300">Only the musical settings are saved. Monitoring always starts off.</p>
    </details>
    {message && <p role="status" className="text-xs text-sky-200">{message}</p>}
  </>
}

function MonitorFile({ title, label, accept, file, choose, remove }: {
  title: string; label: string; accept: string; file?: File
  choose(file: File, picker:HTMLInputElement): void; remove?(): void
}) {
  return <div className="flex items-end gap-2">
    <label className="block min-w-0 flex-1">{title}
      <span className="choice relative focus-within:outline-2 focus-within:outline-sky-400">
        <span className="truncate">{file?.name ?? 'Choose local file'}</span>
        <input type="file" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          accept={accept} aria-label={label} onChange={e => {
            const next = e.target.files?.[0]
            e.target.value = ''
            if (next) choose(next,e.currentTarget)
          }}/>
      </span>
    </label>
    {file && remove && <button className="text-choice" aria-label={accept === '.nam' ? 'Remove amp' : 'Remove cabinet'}
      onClick={remove}>Remove</button>}
  </div>
}

function DelayResults({reading,input,active,following}:{
  reading:Calibration;input:InputRoute;active:boolean;following:boolean
}){
  const {samples,residual,pulses}=reading
  const percent=(score:number)=>(score*100).toFixed(1)+'%'
  const weakest=Math.min(...pulses.map(p=>p.match))
  const next=Math.max(...pulses.map(p=>p.alternative))
  return <section aria-label="Loopback results" className="min-w-0 space-y-2 rounded bg-neutral-950 p-2 text-xs text-neutral-200">
    <div className="font-semibold text-sky-200">{active?'Applied':'Measured · not applied'} · {(samples/48).toFixed(2)} ms</div>
    {reading.format && <p>{formatLabel(reading.format)}</p>}
    <time className="block" dateTime={new Date(reading.measuredAt).toISOString()}>
      Measured {new Date(reading.measuredAt).toLocaleString()}
    </time>
    <p role="status">Median of three bursts · {samples} samples at 48 kHz. Largest difference from the median · {residual} samples.</p>
    <table className="w-full text-right tabular-nums" aria-label="Pulse measurements in samples">
      <thead><tr><th className="text-left">Pulse</th><th>Delay</th><th>Residual</th><th>Match</th></tr></thead>
      <tbody>{pulses.map((pulse,i)=><tr key={i} className="border-t border-neutral-700">
        <th scope="row" className="py-1 text-left">{i+1}</th><td>{pulse.samples}</td>
        <td>{pulse.samples>samples?'+':''}{pulse.samples-samples}</td><td>{percent(pulse.match)}</td>
      </tr>)}</tbody>
    </table>
    <p>Delay and residual are in samples. Residual is each pulse’s delay minus the median.</p>
    <p>Match confidence · weakest match {percent(weakest)}, strongest alternative {percent(next)}. These are waveform correlations.</p>
    <p>Tested {input.mode==='mono'?'mono input':'input '+inputPin(input)}{input.mode==='stereo'?' · first selected pin only':''}.
      {' '}Browser base latency {reading.baseSamples===undefined?'unreported':reading.baseSamples+' samples ('+(reading.baseSamples/48).toFixed(2)+' ms), included in the measurement'}.</p>
    <p>{reading.inputRate?'Input · '+reading.inputRate+' Hz':'Input rate unavailable'} · {input.safe?'Safe mode':'Standard mode'}</p>
    <p>{reusableCalibration(reading,input)
      ?'Studio can recall this result for these devices and pins in this window. Leaving Studio or reconnecting clears it.'
      :'Current route only. Studio cannot recall this result after a change without two selected devices and a confirmed input rate.'}</p>
    {following && <p>With MIDI clock, the correction aligns the capture cursor once. No second clip shift is applied.</p>}
  </section>
}

function ManualDelay({input,apply}:{input:InputRoute;apply(ms:number):void}){
  const measured=!!input.correction?.calibration
  const current=measured?'':String(deviceShift(input))
  const [draft,edit]=useState(current)
  const valid=/^\d{1,3}$/.test(draft) && Number(draft)<=500
  return <div className="space-y-2 border-t border-neutral-700 pt-2">
    <label className="flex flex-wrap items-center justify-between gap-2">Manual delay (ms)
      <input className="h-11 w-20 rounded bg-neutral-950 px-2 text-base" inputMode="numeric"
        value={draft} aria-invalid={!!draft&&!valid} aria-describedby="manual-delay-help"
        onChange={event=>edit(event.target.value)}/>
    </label>
    <p className="text-xs text-neutral-300" id="manual-delay-help">Use whole milliseconds from 0 to 500. {measured
      ?'Applying a manual value replaces the measured delay for this route.'
      :'The setting applies to new recordings and resets when the route changes.'}</p>
    <button className="action secondary h-11 w-full" disabled={!valid||draft===current} onClick={()=>apply(Number(draft))}>
      Use manual delay
    </button>
  </div>
}

export function InputSettings({ arm, applied, input, change, children, passage, lastRoute,plan,clearDelay,manualDelay,routeLost,editPitch }: {
  editPitch?():void
  routeLost():void
  manualDelay(ms:number):void
  plan:TakePlan
  clearDelay():void
  lastRoute?:RouteStatus
  children?:ReactNode
  passage?:Passage
  input: InputRoute; change(input: InputRoute): void
  arm(next: MonitorSetup): void; applied(reading:Calibration): void
}) {
  const channelMenu=useRef<HTMLSelectElement>(null)
  const headphonesCheck=useRef<HTMLInputElement>(null)
  const delayPanel=useRef<HTMLDetailsElement>(null)
  function jump(section:'input'|'monitor'|'delay'){
    if(section==='delay' && delayPanel.current) delayPanel.current.open=true
    const control=section==='input'?channelMenu.current:section==='monitor'?headphonesCheck.current:
      delayPanel.current?.querySelector('summary')
    control?.focus({preventScroll:true})
    control?.scrollIntoView({block:'center'})
  }
  const [outputs, listOutputs]=useState<OutputChoice[]>([])
  const output=selectedOutput()
  const supported=outputSupported()
  const processing=controlsAvailable()
  const [scannedOutputs,markOutputs]=useState(false)
  const [scannedInputs,markInputs]=useState(false)
  async function speaker(action:'find'|'pick'|OutputChoice|undefined) {
    if(task.current) return
    const ctrl=task.current=new AbortController()
    active('Checking playback output…')
    warn('')
    try {
      if(action==='find') {
        const devices=await scanDevices(ctrl.signal,'Output')
        if(ctrl.signal.aborted) return
        const available=devices.filter(d=>d.kind==='audiooutput' && d.deviceId && d.deviceId!=='default')
          .map((d,i)=>({id:d.deviceId,label:d.label || 'Output '+(i+1)}))
        listOutputs(available)
        markOutputs(true)
        if(output&&!available.some(d=>d.id===output.id)) missingSelection()
        else if(!available.length) warn('No additional outputs are visible. Connect a device and retry or use your system sound settings.')
      } else {
        const next=action==='pick'?await awaitRoute(pickOutput(),ctrl.signal):action
        await selectOutput(next,ctrl.signal)
        if(!ctrl.signal.aborted) {
          if(action==='pick')markOutputs(false)
          route(input)
        }
      }
    } catch(e) {
      if(!ctrl.signal.aborted) warn(e instanceof Error && !(e instanceof DOMException)?e.message:'Output selection was cancelled or unavailable.')
    } finally {
      if(ctrl===task.current) { task.current=undefined;active('') }
    }
  }
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const missingInput=!!input.device&&scannedInputs&&!devices.some(d=>d.deviceId===input.device)
  const missingOutput=!!output&&scannedOutputs&&!outputs.some(d=>d.id===output.id)
  const missing=missingInput||missingOutput
  const patch=input.patch??defaultPatch
  const additional=patch.extra??[]
  function pin(side:'left'|'right') {
    const title=input.mode==='stereo'?(side==='left'?'Left source':'Right source'):'Mono source'
    return <label className="min-w-0">{title}
      <select className="choice w-full" aria-label={title} value={patch[side]}
        onChange={e=>{
          const value=Number(e.target.value)
          // Selecting the other pin swaps the pair, including on a stereo interface.
          route({...input,patch:assignPin(patch,side==='left'?0:1,value)})
        }}>
        {Array.from({length:patch.width},(_,i)=><option key={i} value={i+1}>Input {i+1}</option>)}
      </select>
    </label>
  }
  function route(next: InputRoute) {
    confirm(false)
    loopback(false)
    measured(undefined)
    display(undefined)
    stageTuning(undefined)
    tune(false)
    setAmp(undefined)
    setCabinet(undefined)
    warn('')
    change(resetShift(next))
  }
  const [headphones, confirm] = useState(false)
  const [wired, loopback] = useState(false)
  const [lowCut, filter] = useState(true)
  const [vocal,tune]=useState(false)
  const [timing,rated]=useState<VocalTiming|null>()
  const [pass,recheck]=useState(0)
  const latency=tuningLatency(input,output?.id)
  useEffect(()=>{
    if(!vocal) return
    return probeVoice(rated)
  },[vocal,pass])
  const [profile]=useState(recallTuning)
  const [tuning,configure]=useState(profile.tuning)
  const [preset,stageTuning]=useState<ReturnType<typeof desktopTuning>>()
  const [tuningMessage,setTuningMessage]=useState(profile.message)
  const [compress, dynamics] = useState(false)
  const [db, gain] = useState(-18)
  const [report, display] = useState<NamReport>()
  const [amp, setAmp] = useState<File>()
  const [cabinet, setCabinet] = useState<File>()
  const [delay, measured] = useState<Calibration>()
  const appliedDelay=input.correction?.calibration
  const evidence=delay??appliedDelay
  const unavailable=calibrationUnavailable()
  const checkingDelay=useRef(false)
  const results=useRef<HTMLDivElement>(null)
  const [busy, active] = useState('')
  const [error, warn] = useState('')
  const task = useRef<AbortController | undefined>(undefined)
  useEffect(()=>{
    if(delay&&!busy) {
      results.current?.focus({preventScroll:true})
      results.current?.scrollIntoView({block:'nearest'})
    }
  },[delay,busy])
  const checkingPins=useRef(false)
  const [pinGeneration,invalidatePins]=useState(0)
  useEffect(() => {
    function reset() {
      invalidatePins(n=>n+1)
      if(checkingPins.current) warn('Input check stopped. Keep Studio in front and check the audio route.')
      if(checkingDelay.current) warn('Measurement stopped. Keep Studio in front and check the audio route.')
      listOutputs([])
      markOutputs(false)
      markInputs(false)
      setDevices([])
      confirm(false)
      loopback(false)
      measured(undefined)
      display(undefined)
      rated(null)
      stageTuning(undefined)
      task.current?.abort()
    }
    const hidden = () => { if (document.hidden) reset() }
    window.addEventListener('pagehide',reset)
    document.addEventListener('visibilitychange', hidden)
    navigator.mediaDevices?.addEventListener('devicechange', reset)
    return () => {
      window.removeEventListener('pagehide',reset)
      document.removeEventListener('visibilitychange', hidden)
      navigator.mediaDevices?.removeEventListener('devicechange', reset)
      task.current?.abort()
    }
  }, [])
  // A browser can omit a devicechange event. A completed inventory that
  // no longer confirms our selection must retire the same safety evidence,
  // even when the browser simply withheld that device from the list.
  function retireRoute(){
    invalidatePins(n=>n+1)
    confirm(false)
    loopback(false)
    measured(undefined)
    display(undefined)
    rated(null)
    stageTuning(undefined)
    tune(false)
    routeLost()
  }
  function missingSelection(){
    retireRoute()
    warn('Studio could not confirm the selected route. Monitoring, assignments and delay are off. Reconnect and check again, or choose another device.')
  }
  const testing='Checking input levels…'
  async function testPins(report:(levels:PinLevels)=>void){
    if(task.current) return
    const ctrl=task.current=new AbortController()
    active(testing)
    checkingPins.current=true
    warn('')
    confirm(false)
    loopback(false)
    measured(undefined)
    try{
      await checkPins(input,ctrl.signal,report)
    }catch(e){
      if(!ctrl.signal.aborted){
        if(e instanceof InputRouteChanged || e instanceof InputUnavailable) retireRoute()
        else invalidatePins(n=>n+1)
        warn(e instanceof Error?e.message:'Input check failed.')
      }
    }finally{
      checkingPins.current=false
      if(task.current===ctrl){task.current=undefined;active('')}
    }
  }
  async function findDevices() {
    if(task.current) return
    const ctrl = task.current = new AbortController()
    active('Checking recording inputs…')
    warn('')
    try {
      const all=await inputInventory(ctrl.signal,input.device)
      const options = all.filter(d => d.kind === 'audioinput' && d.deviceId)
      if (ctrl.signal.aborted) return
      setDevices(options)
      markInputs(true)
      if(supported) markOutputs(true)
      if(input.device&&!options.some(d=>d.deviceId===input.device) ||
          supported&&output&&!all.some(d=>d.kind==='audiooutput'&&d.deviceId===output.id)) missingSelection()
      else if(!options.length) warn('No selectable inputs. Use the system default.')
      if(supported) listOutputs(all.filter(d=>d.kind==='audiooutput' && d.deviceId && d.deviceId!=='default')
        .map((d,i)=>({id:d.deviceId,label:d.label || 'Output '+(i+1)})))
    } catch (error) {
      if(ctrl.signal.aborted)return
      if(error instanceof InputUnavailable){
        setDevices([])
        markInputs(true)
        retireRoute()
      }
      warn(error instanceof Error ? error.message : 'Input selection unavailable.')
    } finally { active(''); task.current = undefined }
  }
  const presetReview=useRef<HTMLElement>(null)
  const presetInput=useRef<HTMLInputElement|null>(null)
  function dismissPreset(){
    stageTuning(undefined)
    presetInput.current?.focus()
    presetInput.current=null
  }
  useLayoutEffect(()=>{
    const picker=presetInput.current
    if(!picker || busy || !picker.isConnected)return
    const active=picker.ownerDocument.activeElement
    if(active===picker || active===picker.ownerDocument.body || active===picker.closest('dialog')){
      const target=presetReview.current??picker
      target.focus()
    }
    if(!preset)presetInput.current=null
  },[busy,preset])
  async function readPreset(file:File, picker:HTMLInputElement) {
    if(task.current)return
    const ctrl=task.current=new AbortController()
    stageTuning(undefined)
    confirm(false)
    warn('')
    presetInput.current=picker
    active('Reading Pitch Correct preset…')
    try {
      const imported=await awaitRoute(readDesktopTuning(file,ctrl.signal),ctrl.signal)
      if(!ctrl.signal.aborted)stageTuning(imported)
    }catch(error){
      if(!ctrl.signal.aborted)warn(error instanceof Error?error.message:'Could not read the tuning preset.')
    }finally{
      if(task.current===ctrl){active('');task.current=undefined}
    }
  }
  function selectFiles(file?: File, ir?: File) {
    // Changing either file invalidates the previous admission. Explicitly
    // removing the cabinet runs the gate again for the bare amp.
    if(file!==amp || ir!==cabinet)confirm(false)
    display(undefined)
    setAmp(file)
    setCabinet(ir)
    warn('')
    if (file) void run(file, ir)
  }
  async function run(file?: File|LocalAmp, ir?: File,sustained=false) {
    if(task.current)return
    const ctrl = task.current = new AbortController()
    warn('')
    active(sustained?'Checking four consecutive A1 timing windows…':ir ? 'Testing amp and cabinet together…' : file ? 'Checking local NAM capture…' : 'Measuring input delay…')
    try {
      if (file) {
        display(undefined)
        if(!(file instanceof File)){
          // A slow or cancelled library read must never restore a stale rig.
          confirm(false)
          setAmp(undefined)
          active('Verifying the saved amp…')
          file=await awaitRoute(savedFile(file),ctrl.signal)
          if(ctrl.signal.aborted)return
          setAmp(file)
          active(ir?'Testing amp and cabinet together…':'Checking local NAM capture…')
        }
        const result = await checkNam(file, ctrl.signal, ir,sustained)
        if (!ctrl.signal.aborted) display(result)
      } else {
        measured(undefined)
        checkingDelay.current=true
        const value = await calibrate(ctrl.signal, input)
        if (!ctrl.signal.aborted) measured(value)
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        if(e instanceof CalibrationRouteChanged || e instanceof InputUnavailable) retireRoute()
        warn(e instanceof Error ? e.message : 'Check failed.')
      }
    } finally { checkingDelay.current=false; active(''); task.current = undefined }
  }
  const setup:MonitorSetup={ db, lowCut, compress, ...(vocal?{tuning}:{nam:report?.setup}) }
  const unverified=monitoringOutputWarning()
  const blocked=missing || !!preset || !headphones || vocal && (input.mode==='stereo' || !timing?.allowed || !latency.allowed) || (!!amp || !!cabinet) && !report?.setup
  const offline=amp && report && !report.setup ? {amp,cabinet}:undefined
  async function listen(dry:boolean) {
    if(!passage || !headphones || task.current) return
    const ctrl=task.current=new AbortController()
    warn('')
    active(dry?'Playing dry passage…':offline?'Rendering and playing offline NAM…':'Playing monitor effects…')
    try {
      const settings=dry?{db,lowCut:false,compress:false}:setup
      await audition(passage,input.mode==='stereo',settings,ctrl.signal,dry?undefined:offline)
    } catch(e) {
      if(!ctrl.signal.aborted) {
        if(e instanceof OutputUnavailable) {
          retireRoute()
          warn('Output changed. Monitoring, assignments and delay are off. Check your headphones and try again.')
        } else {
          confirm(false)
          warn(e instanceof Error?e.message:'Preview stopped. Check your headphones.')
        }
      }
    } finally {active('');task.current=undefined}
  }
  return <div className="space-y-3 text-sm leading-relaxed">
    <fieldset className="min-w-0 space-y-3" disabled={!!busy}>
      <TakeReadiness plan={plan} input={input} clear={clearDelay} jump={jump}/>
      <div className="space-y-2 border-b border-zinc-700 pb-3">
        {lastRoute && <div className="space-y-1 break-words rounded bg-neutral-950 p-2 text-xs" aria-label="Last audio route" role="group">
          <p className="font-medium">Last {lastRoute.input?'recording':'playback'} · {lastRoute.rate} Hz</p>
          {lastRoute.input && <p>In · {lastRoute.input}</p>}
          <p>Out · {lastRoute.output}</p>
          {(lastRoute.format || lastRoute.timing) && <details>
            <summary className="min-h-11 cursor-pointer py-3">Browser audio details</summary>
            {lastRoute.format && <p>{lastRoute.format}</p>}
            {lastRoute.timing && <p>{lastRoute.timing}</p>}
            <p className="text-zinc-400">Use a wired loopback to measure total recording delay.</p>
          </details>}
          <p className="text-zinc-400">Browser channel numbers. Check the physical connections before recording.</p>
        </div>}
        {supported ? <div className="space-y-2 border-b border-neutral-700 pb-3">
          <label>Playback output
            <select className="choice w-full min-w-0" aria-label="Playback output" value={output?.id??''}
              onChange={e=>{
                const id=e.target.value
                const target=outputs.find(o=>o.id===id)
                if(!id || target) void speaker(target)
              }}>
              <option value="">System default</option>
              {output && !outputs.some(o=>o.id===output.id) && <option value={output.id}>{output.label}</option>}
              {outputs.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          {missingOutput &&
            <p className="text-xs text-amber-200" role="status">Selected output not listed. Reconnect and use Find outputs or choose System default. Studio keeps your selection.</p>}
          <div className="flex flex-wrap gap-2">
            <button className="text-choice" onClick={()=>void speaker('find')}>Find outputs</button>
            {hasOutputPicker() && <button className="text-choice" onClick={()=>void speaker('pick')}>Choose output…</button>}
          </div>
          <p className="text-xs text-zinc-400">This window only. Changing output resets monitoring. Recheck your headphones before recording.</p>
        </div> : <p className="text-xs text-zinc-400">Playback follows the system output. Change it in your device’s sound settings.</p>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={!!input.safe} onChange={e=>route({...input,safe:e.target.checked?true:undefined})}/> Audio safe mode
        </label>
        <p className="text-xs text-zinc-400">Requests a larger recording buffer for this window. The browser controls buffer size. Monitoring can be delayed. Measure again after switching.</p>
        <label>Recording input
          <select className="choice w-full" aria-label="Recording input" ref={channelMenu} value={input.device ?? ''}
            onChange={e => route({ ...input, device:e.target.value || undefined,
              deviceLabel:devices.find(d=>d.deviceId===e.target.value)?.label,patch:undefined })}>
            <option value="">System default</option>
            {input.device && !devices.some(d => d.deviceId === input.device) && <option value={input.device}>{input.deviceLabel||'Selected input'}</option>}
            {devices.map((d,i) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Input ' + (i+1)}</option>)}
          </select>
        </label>
        {missingInput &&
          <p className="text-xs text-amber-200" role="status">Selected input not listed. Reconnect and use Find inputs or choose System default. Studio keeps your selection.</p>}
        <button className="text-choice" onClick={() => void findDevices()}>Find inputs · requests mic access</button>
        {(processing || input.requireUnprocessed) && <>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={!!input.requireUnprocessed}
              onChange={e=>route({...input,requireUnprocessed:e.target.checked?true:undefined})}/>
            Require browser processing off
          </label>
          <p className="text-xs text-neutral-400">Studio asks for auto gain, echo cancellation and noise suppression to be off.
            {input.requireUnprocessed?' Recording stops if the browser cannot confirm all three. Check input levels first.':
              ' Enable to require confirmation before recording.'} Hardware processing may still apply.</p>
        </>}
        <label className="block">Record channels
          <select className="choice w-full" aria-label="Record channels" value={input.mode}
            onChange={e => route({ ...input, mode:e.target.value as InputMode })}>
            {Object.keys(inputs).map(mode => <option key={mode} value={mode}>{inputName({mode:mode as InputMode,patch})}</option>)}
          </select>
        </label>
        {input.mode!=='mono' && <details className="py-1">
          <summary className="min-h-11 cursor-pointer">Interface inputs · {patch.width} channels</summary>
          <label className="block">Interface channel count
            <select aria-label="Interface channel count" className="choice w-full" value={patch.width}
              onChange={e=>route({...input,patch:{width:Number(e.target.value),left:1,right:2}})}>
              {[2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            {input.mode!=='right' && pin('left')}
            {input.mode!=='left' && pin('right')}
          </div>
          <p className="text-xs text-zinc-400">Choose the exact count exposed by one device. Selecting an assigned input swaps the two sources. The tuner and latency test use the first recorded channel.</p>
        </details>}
        {input.mode==='stereo' && <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0" checked={!!input.separate}
            onChange={e=>route({...input,separate:e.target.checked?true:undefined})}/>
          Record inputs {patch.left} and {patch.right} to separate mono tracks
        </label>}
        {input.separate && patch.width>2 && <fieldset>
          <legend>Additional mono tracks</legend>
          <div className="grid grid-cols-2 gap-x-2">
            {Array.from({length:patch.width},(_,i)=>i+1).filter(pin=>pin!==patch.left && pin!==patch.right)
              .map(pin=><label className="flex min-h-11 items-center gap-2" key={pin}>
                <input type="checkbox" className="size-5 shrink-0" checked={additional.includes(pin)}
                  onChange={e=>{
                    const extra=e.target.checked?[...additional,pin]:additional.filter(n=>n!==pin)
                    route({...input,patch:{...patch,extra}})
                  }}/>
                Input {pin}
              </label>)}
          </div>
          {!!additional.length && <details>
            <summary className="min-h-11 cursor-pointer py-2">Recording order · {patchPins(patch).join(' → ')}</summary>
            <p className="text-xs text-neutral-400">Swap two inputs without removing a channel. Reassign recording destinations after changing the order.</p>
            <div className="grid grid-cols-2 gap-2">
              {patchPins(patch).map((pin,index)=><label className="min-w-0" key={index}>Track {index+1}
                <select aria-label={'Recording order '+(index+1)} className="choice w-full"
                  value={pin} onChange={e=>route({...input,patch:assignPin(patch,index,Number(e.target.value))})}>
                  {patchPins(patch).map(value=><option key={value} value={value}>Input {value}</option>)}
                </select>
              </label>)}
            </div>
          </details>}
          <p className="text-xs text-zinc-400">Record {2+additional.length} inputs together. Headphones monitor inputs {patch.left} and {patch.right} only.</p>
        </fieldset>}
        <CheckInputs key={pinGeneration} input={input} test={testPins} running={busy===testing}/>
        <fieldset className="min-w-0" disabled={missing}>{children}</fieldset>
        <p className="text-xs text-zinc-400">Changes apply immediately for this window. Left, right and stereo require the chosen channel count. {input.correction?.calibration
            ? 'Measured delay · '+input.correction.calibration.samples+' samples at 48 kHz.'
            : 'Delay · '+deviceShift(input)+' ms.'} Measured delays can follow a selected input and output in this window. Reconnecting devices or leaving Studio clears them.</p>
      </div>
      <p className="text-zinc-300">Monitor just the next take. The recording stays dry. Use wired headphones at low volume. Speakers can feed back. Mute before unplugging.</p>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" ref={headphonesCheck} disabled={missing} checked={headphones}
        onChange={e => { confirm(e.target.checked); loopback(false); measured(undefined) }}/> I’m wearing wired headphones</label>
      <label className="flex items-center gap-3">Level
        <input className="min-w-0 flex-1" aria-label="Monitor level" type="range" min={-42} max={-6} value={db} onChange={e => gain(e.target.valueAsNumber)}/>
        <span className="tabular-nums">{db} dB</span>
      </label>
      <div className="flex flex-wrap items-center gap-x-5">
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={lowCut} onChange={e => filter(e.target.checked)}/> Low cut · 80 Hz</label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={compress} onChange={e => dynamics(e.target.checked)}/> Compressor</label>
      </div>
      {input.mode === 'stereo' ? <p className="text-xs text-zinc-400">For vocal tuning or a live NAM amp, choose a single input.</p> : <>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={vocal} disabled={!!amp||!!cabinet}
          onChange={e=>{stageTuning(undefined);rated(undefined);tune(e.target.checked)}}/> Vocal tuning</label>
        {vocal?<div className="grid gap-2">
          <p className="text-xs text-neutral-300">For one voice at a time. During recording, In shows the dry note and cents before correction (A4 = 440 Hz). The take stays dry. Turn off to use NAM. {latency.label}</p>
          <p className="text-xs text-neutral-300" role="status">{timing===undefined?'Checking vocal tuning without the microphone…':
            timing?.allowed?'Tuning check · '+Math.ceil(timing.worst*100)+'% of the available time in the slowest simulated batch. Live performance may vary.':
            'Tuning check unavailable or too slow. Turn tuning off to monitor without pitch correction or try the check again.'}</p>
          {timing && <p className="text-xs text-neutral-300">Worker load · {Math.ceil(timing.average*100)}% average · {Math.ceil(timing.worst*100)}% highest across 32 batches. This does not measure device latency.</p>}
          <button className="action secondary" disabled={timing===undefined || !!busy}
            onClick={()=>{rated(undefined);recheck(n=>n+1)}}>Recheck vocal tuning</button>
          <MonitorFile title="Desktop Pitch Correct · .ospreset" label="Review desktop tuning preset"
            accept=".ospreset,.json,application/json" choose={(file,picker)=>void readPreset(file,picker)}/>
          {preset?<section role="group" ref={presetReview} tabIndex={-1} aria-label="Desktop tuning review" className="min-w-0 space-y-2 rounded bg-neutral-950 p-2 text-xs">
            <p className="break-all font-medium"><bdi>{preset.name}</bdi></p>
            <p>{preset.custom?'Custom targets':'Target notes'} · {preset.targets}</p>
            <p>Correction {Math.round(preset.tuning.amount*100)}% · Mix {Math.round(preset.tuning.mix!*100)}% · Response {preset.tuning.responseMs} ms
              {preset.originalMs!==preset.tuning.responseMs&&' (desktop '+Number(preset.originalMs.toFixed(2))+' ms)'}</p>
            <p>Uses the nearest portable response and whole percentages. Omits humanize, formants, detector settings and MIDI output. The live algorithms differ. Monitoring stays off.</p>
            <div className="flex flex-wrap gap-2">
              <button className="action primary grow" onClick={()=>{
                configure(preset.tuning)
                dismissPreset()
                confirm(false)
                rated(undefined)
                recheck(n=>n+1)
                setTuningMessage('Desktop targets loaded for this setup. Use Save tuning here to keep them.')
              }}>Use these settings</button>
              <button className="action secondary grow" onClick={dismissPreset}>Cancel preset</button>
            </div>
          </section>:<TuningControls tuning={tuning} configure={configure} message={tuningMessage} report={setTuningMessage}/>}
        </div>:<>
        <MonitorFile title="NAM · A1 live or LSTM 1×3 offline · 48 kHz" label="Test live amp capture" accept=".nam" file={amp}
          choose={file => selectFiles(file, cabinet)} remove={() => selectFiles()}/>
        <CaptureLibrary monitor load={amp=>void run(amp,cabinet)}/>
        <MonitorFile title="Cabinet IR · mono WAV" label="Live cabinet WAV" accept=".wav,audio/wav" file={cabinet}
          choose={ir => selectFiles(amp, ir)} remove={() => selectFiles(amp)}/>
        <p className="text-xs text-zinc-400">Optional cabinet up to 1,024 samples at 48 kHz and 64 KiB. Studio tests the amp and cabinet together on this device. Removing the amp also removes the cabinet.</p>
        {cabinet && !amp && <p>Choose an amp to test this cabinet.</p>}
        {!!(amp || cabinet) && !headphones && <p className="text-xs text-amber-200">Confirm your wired headphones after selecting an amp or cabinet.</p>}
        {report && <div role="status" className="break-words text-xs text-zinc-300">
          {'blocks' in report && <p>Worker test · {report.blocks} blocks · {report.sustained?(report.allowed?'worst of four windows · ':'failed window · '):''}mean {report.meanMs.toFixed(2)} ms · p99 {report.p99Ms.toFixed(2)} ms · max {report.maxMs.toFixed(2)} ms
            <br/>A1 reactor memory · {(report.reactorBytes/1048576).toFixed(2)} MiB</p>}
          {'reports' in report && report.sustained && <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sky-200">Timing windows · {report.reports.length} of 4</summary>
            <ol className="space-y-1 tabular-nums">{report.reports.map((window,index)=><li key={index}>
              {index+1} · {window.allowed?'Pass':'Stopped'} · mean {window.meanMs.toFixed(2)} ms · p99 {window.p99Ms.toFixed(2)} ms · max {window.maxMs.toFixed(2)} ms
            </li>)}</ol>
            <p>Each 2,048-block window must show measurable timings. A single failed window disables live NAM. Dry recording stays available.</p>
          </details>}
          <p>{report.message}</p>
        </div>}
        {amp && report && 'blocks' in report && !busy && <>
          <button className="choice" onClick={()=>void run(amp,cabinet,true)}>Run sustained A1 check</button>
          <p className="text-xs text-zinc-400">Test up to 22 seconds of simulated input in a worker. The first failed window stops the check. No microphone or playback. This cannot measure physical latency.</p>
        </>}
        {offline && <p className="text-xs text-amber-200">Live NAM is off. {passage?'Compare this clip below. ':'Select a recorded clip to compare. '}
          Remove the amp to monitor without it. To print the sound later use Effects, pitch &amp; NAM.</p>}
        {amp && !busy && !report?.setup && !(report && 'offline' in report) &&
          <button className="text-choice" onClick={() => selectFiles(amp, cabinet)}>Retest NAM</button>}
        </>}
      </>}
      {passage && <div className="space-y-2 rounded bg-neutral-950 p-2">
        <p className="truncate">Compare · {passage.clip.name}</p>
        <p className="text-xs text-zinc-400">Compare up to four seconds at the playhead, or from the clip start. Dry bypasses monitor FX. Printed effects stay in the source.
          {input.mode!=='stereo'?' Mono uses the first channel.':''} No mic access needed.</p>
        {editPitch&&<>
          <button className="choice" disabled={!!preset} onClick={editPitch}>Edit original pitch</button>
          <p className="text-xs text-zinc-400">Open the original audio and any saved edits in Pitch. Monitor effects and tuning settings stay out of the clip.</p>
        </>}
        <div className="flex flex-wrap gap-2">
          <button className="action secondary grow" disabled={!headphones} onClick={()=>void listen(true)}>Play dry</button>
          <button className="action secondary grow" disabled={offline?!headphones:blocked}
            onClick={()=>void listen(false)}>{offline?'Preview offline NAM':'Play with FX'}</button>
        </div>
      </div>}
      {unverified&&<p className="text-xs text-amber-200" role="status">{unverified}</p>}
      <button className="action primary w-full" disabled={blocked||!!unverified}
        onClick={() => arm(setup)}>
        <Headphones size={16}/> Monitor next take{report?.setup?.cabinet ? ' with NAM + cabinet' : report?.setup ? ' with NAM' : ''}
      </button>
      <details ref={delayPanel} className="border-t border-zinc-700 pt-3">
        <summary className="cursor-pointer py-2 font-medium">Measure recording delay</summary>
        <div className="min-w-0 space-y-3">
          <p className="font-medium text-sky-200">{appliedDelay?'Active · '+appliedDelay.samples+' samples':
            input.correction?'Manual · '+deviceShift(input)+' ms · '+deviceShift(input)*48+' samples':'No delay applied'}</p>
          {unavailable?<p className="text-amber-200">{unavailable}</p>:<>
            <p className="text-zinc-300">Connect an interface output directly to a line input. Turn off direct monitoring.
              This plays three quiet test bursts and measures the return locally. No recording is kept.</p>
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" disabled={missing} checked={wired}
              onChange={e => { loopback(e.target.checked); confirm(false); measured(undefined) }}/> Line loopback is connected</label>
            <button className="action secondary h-11 w-full" disabled={missing||!wired} onClick={() => void run()}>Measure delay</button>
          </>}
          {evidence && <div ref={results} tabIndex={-1} className="min-w-0 space-y-2">
            <DelayResults reading={evidence} input={input} active={!delay} following={plan.following}/>
            {delay && <button className="action primary h-11 w-full" onClick={()=>applied(delay)}>Apply {(delay.samples/48).toFixed(2)} ms</button>}
          </div>}
          <fieldset className="min-w-0" disabled={missing}>
            <ManualDelay key={JSON.stringify([calibrationRoute(input),input.device,output?.id,appliedDelay?.measuredAt,deviceShift(input)])}
              input={input} apply={ms=>{measured(undefined);loopback(false);warn('');manualDelay(ms)}}/>
          </fieldset>
        </div>
      </details>
    </fieldset>
    {busy && <div role="status" className="sticky bottom-0 flex items-center justify-between gap-2 bg-neutral-900 px-2 py-1">{busy} <button className="text-choice" onClick={() => task.current?.abort()}>{busy===testing?'Stop input check':'Cancel'}</button></div>}
    {error && <p className="text-amber-200" role="alert">{error}</p>}
  </div>
}

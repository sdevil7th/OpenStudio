import { PreviewOutput } from '../live/previewOutput'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { RATE, readFrames, type Clip } from '../session'
import { detectTransients } from '../clipAudio'
import { rangeSeconds } from '../stream/range'
import type { Snapshot } from '../library'
import { parseGrooveDocument, serializeGrooveDocument, GROOVE_DOCUMENT_MAX_BYTES } from '../../src/utils/grooveExchange'
import type { TimingGroove } from '../../src/utils/audioWarp'
import { fitBeats, captureGroove, addAnchors, checkMap, maxAnchors, snapAnchors, type Anchor } from './map'
import { pitchMap, recallWarp } from './recipe'
import { installWarp, renderWarp, type Render } from './render'

type Units = 'seconds' | 'frames'
type Pair = {source:string; target:string}
interface Draft { units: Units; points: Pair[]; length: string }
const field='min-h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-950 px-2 text-sm tabular-nums'

function format(points: Anchor[], units: Units): Draft {
  const value = units === 'seconds' ? rangeSeconds : String
  return { units, length:value(points[points.length-1].target),
    points:points.slice(1,-1).map(({source,target})=>({source:value(source),target:value(target)})) }
}

function parse(draft:Draft, frames:number) {
  const value = (text:string)=> {
    const n = Number(text)
    if (!text.trim() || n < 0) return NaN
    return draft.units === 'seconds' ? Math.round(n*RATE) : n
  }
  return [{source:0,target:0}, ...draft.points.map(({source,target})=>({source:value(source),target:value(target)})),
    {source:frames,target:value(draft.length)}]
}

function Diagram({map,render}:{map:Anchor[];render?:Render}) {
  const last = map[map.length-1]
  const x = (frame:number)=>3+frame*394/Math.max(last.source,last.target)
  function wave(pairs:Float32Array|undefined,y:number,length:number){
    if (!pairs) return null
    let d=''
    for(let i=0;i<pairs.length;i+=2)
      d+='M'+x(i*length/pairs.length)+','+(y-18*Math.min(1,pairs[i+1]))+'V'+(y-18*Math.max(-1,pairs[i]))
    return <path d={d} stroke="#65bcff" strokeWidth="1.6"/>
  }
  return <div className="grid gap-1 text-xs text-zinc-300">
    <span>Source · {rangeSeconds(last.source)} s</span>
    <svg className="h-28 w-full rounded bg-neutral-950" viewBox="0 0 400 116" preserveAspectRatio="none"
      aria-label="Source and target anchor positions" role="img">
      <rect x="3" y="3" width={x(last.source)-3} height="40" fill="#173044"/>
      <rect x="3" y="73" width={x(last.target)-3} height="40" fill="#173044"/>
      {wave(render?.before,23,last.source)}
      {wave(render?.after,93,last.target)}
      {map.map(({source,target},i)=><path key={i} d={'M'+x(source)+',3V43L'+x(target)+',73V113'} fill="none" stroke="#ffc96e" strokeWidth="1.6"/>)}
    </svg>
    <span>Target · {rangeSeconds(last.target)} s · {Number((last.target/last.source*100).toFixed(2))}%</span>
  </div>
}

type Props = Snapshot & {download(blob:Blob,name:string):void|Promise<void>;clip:Clip; budget:number; action:ReactNode; save(next:Snapshot, reason:string):Promise<void>}
type Monitor = 'original' | 'warp'

export function WarpEditor({doc,media,download,clip,budget,action,save}:Props) {
  const initial = (length:number) => format([{source:0,target:0},{source:clip.length,target:length}],'seconds')
  const [draft,setDraft] = useState(()=>initial(clip.length))
  const [semitones,transpose]=useState(0)
  const [beats,setBeats]=useState('4')
  const saved=clip.warpSource
  const offset=clip.offset+(saved?.dryClock?clip.processing!.offset:0)
  const prior=useMemo(()=>saved && recallWarp(saved,offset,clip.length),[saved,offset,clip.length])
  const [print,setPrint] = useState<Render>()
  const [grid,division] = useState(0.25)
  const [strength,amount] = useState(100)
  const [groove,selectGroove]=useState<TimingGroove>()
  const [steps,setSteps]=useState('16')
  const [swing,delay] = useState(0)
  const [threshold,setThreshold] = useState('-28')
  const [spacing,setSpacing] = useState('100')
  const [progress,report] = useState<number>()
  const [saving,setSaving] = useState(false)
  const [playing,setPlaying] = useState<Monitor>()
  const [error,fail] = useState('')
  const job = useRef<AbortController|null>(null)
  const player = useRef<PreviewOutput|null>(null)
  const state = {doc,media}
  const busy = progress!==undefined || saving
  const map = parse(draft,clip.length)
  let issue = ''
  try { checkMap(map,clip.length); pitchMap(map,semitones) }
  catch (e) { issue = e instanceof Error ? e.message : 'Check the marker positions.' }
  const message = (e:unknown)=>fail(e instanceof Error?e.message:'Could not process the selected audio.')

  function stop() {
    void player.current?.close()
    player.current = null
    setPlaying(undefined)
  }

  useEffect(()=>{
    const hide=()=>{ if (document.hidden) stop() }
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      job.current?.abort()
      void player.current?.close()
      player.current=null
      document.removeEventListener('visibilitychange',hide)
    }
  },[])

  async function listen(what:Monitor) {
    stop()
    if (playing===what || !print) return
    fail('')
    let route:PreviewOutput|undefined
    try {
      route = player.current = new PreviewOutput(()=>{
        if (player.current!==route) return
        stop()
        fail('Audio output changed. Check the output and preview again.')
      })
      setPlaying(what)
      const ctx=await route.resume()
      if (!ctx || player.current!==route) return
      const sound = what==='warp' ? print.sound : await readFrames(print.source,clip.offset,clip.length)
      if (player.current!==route || !route.active()) return
      if (document.hidden) { stop(); return }
      const buffer = ctx.createBuffer(sound.length, sound[0].length, RATE)
      sound.forEach((plane,i)=>buffer.getChannelData(i).set(plane))
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.onended = ()=>{ if (player.current===route) stop() }
      src.connect(ctx.destination)
      src.start()
    } catch {
      if (!route || player.current===route) { stop(); fail('Audio preview is unavailable.') }
    }
  }

  function edit(next:Draft) {
    stop()
    setDraft(next)
    setPrint(undefined)
    fail('')
  }

  function fit() {
    try {
      const next=fitBeats(doc,clip.start,clip.length,Number(beats))
      pitchMap(next,semitones)
      selectGroove(undefined)
      edit(format(next,draft.units))
    } catch(e){message(e)}
  }

  function insert() {
    try { edit(format(addAnchors(map),draft.units)) }
    catch (e) { message(e) }
  }

  async function exchange(file?:File) {
    if (busy || job.current) return
    setSaving(true)
    fail('')
    try {
      if (file) {
        if (!file.size || file.size>GROOVE_DOCUMENT_MAX_BYTES) throw Error('Choose a groove up to 64 KiB.')
        selectGroove(parseGrooveDocument(await file.text()))
        edit(draft)
      } else {
        const timing=captureGroove(doc,clip.start,map,grid,Number(steps))
        await download(new Blob([serializeGrooveDocument(timing)],{type:'application/json'}),'OpenStudio-groove.json')
      }
    } catch (e) {message(e instanceof SyntaxError?Error('Invalid groove file.'):e)}
    finally {setSaving(false)}
  }

  function snap() {
    try {
      const next = snapAnchors(doc,clip.start,map,grid,strength,swing,groove)
      if (next.every((m,i)=>m.target===map[i].target)) throw Error('The anchors already match this grid.')
      edit(format(next,draft.units))
    } catch (e) { message(e) }
  }

  async function run(mode:'detect'|'render'|'save') {
    if (job.current) return
    const controller = job.current = new AbortController()
    const task = {signal:controller.signal,progress:report}
    stop()
    fail('')
    try {
      if (mode==='save') {
        if (!print) throw Error('Render the warp first.')
        setSaving(true)
        await save(installWarp(state,clip,print,budget),'audio warp')
      } else {
        report(0)
        if (mode==='detect') {
          if (!threshold || !spacing || +spacing < 100) throw Error('Enter a threshold and an attack gap of 100–1000 ms.')
          const attacks = await detectTransients(state,clip.id,+threshold,+spacing,task)
          task.signal.throwIfAborted()
          edit(format(addAnchors(map,attacks),draft.units))
        } else {
          const result = await renderWarp(state,clip,map,budget,task,semitones,groove)
          task.signal.throwIfAborted()
          setPrint(result)
        }
      }
    } catch (e) {
      if (!task.signal.aborted) message(e)
    } finally {
      job.current=null
      report(undefined)
      setSaving(false)
    }
  }

  const step = draft.units==='frames' ? '1' : 'any'
  return <div className="grid min-w-0 gap-3 text-sm" data-saving={busy}>
    <fieldset className="grid min-w-0 gap-3" disabled={busy}>
      {action}
      <p>Move an attack, set the duration or transpose the whole clip. Times start at its left edge. Pitch shifts are relative to this audio and also shift its formants.</p>
      {saved && (prior ?
        <button type="button" className="action secondary" onClick={()=>{
          transpose(prior.semitones)
          selectGroove(prior.groove)
          edit(format(prior.map,draft.units))
        }}>{prior===saved?'Recall saved warp':'Recall trimmed warp'}</button> :
        <p>This trim falls outside the saved warp or leaves an unsafe segment. {saved.dryClock&&
          'The full map is on the original source. Use Restore dry in Clip processing first. This removes rack and pitch edits. '}
          In Position, source offset and length, set Source offset to {saved.offset} frames and Length to {saved.map[saved.map.length-1].source} frames.</p>)}
      <label>Pitch shift (semitones)
        <select className={field} value={semitones} onChange={e=>{transpose(Number(e.target.value));edit(draft)}}>
          {Array.from({length:25},(_,i)=>i-12).map(n=><option key={n} value={n}>
            {n===0?'0 · Keep pitch':n>0?'+'+n:String(n)}
          </option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label>Time units
          <select className={field} value={draft.units} disabled={!!issue}
            onChange={e=>edit(format(map,e.target.value as Units))}>
            <option value="seconds">Seconds</option>
            <option value="frames">Frames · 48 kHz</option>
          </select>
        </label>
        <label>New length
          <input aria-label={'Target length ('+draft.units+')'} className={field} type="number" min="0" step={step} value={draft.length}
            onChange={e=>edit({...draft,length:e.target.value})}/>
        </label>
      </div>
      {!issue && <Diagram map={map} render={print}/>}
      <p className="text-xs text-zinc-400">Use 0.1–120 seconds. Keep each segment at least 100 ms and between 50% and 200% of its original length.</p>
      {draft.points.length>0 && <div className="max-h-52 overflow-auto">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px] gap-1 text-xs text-zinc-300">
          <span>Source</span><span>Target</span><span/>
          {draft.points.map((point,i)=>
            <Fragment key={i}>
              {(['source','target'] as const).map(key=>
                <input key={key} aria-label={'Anchor '+(i+1)+' '+key+' ('+draft.units+')'} type="number" min="0" step={step}
                  className={field} value={point[key]} onChange={e=>edit({...draft,
                    points:draft.points.map((p,n)=>i===n ? {...p,[key]:e.target.value} : p)})}/>)}
              <button type="button" className="grid min-h-11 place-items-center" aria-label={'Remove anchor '+(i+1)}
                onClick={()=>edit({...draft,points:draft.points.filter((_,n)=>n!==i)})}><X size={16}/></button>
            </Fragment>)}
        </div>
      </div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="action secondary" disabled={!!issue||draft.points.length>=maxAnchors} onClick={insert}>Add anchor</button>
        <button type="button" className="action secondary" disabled={!!issue||draft.points.length>=maxAnchors} onClick={()=>void run('detect')}>Detect attacks</button>
        <button type="button" className="action secondary" onClick={()=>{transpose(0);edit(initial(clip.length))}}>Reset warp</button>
      </div>
      <details>
        <summary className="min-h-11 cursor-pointer">Fit a steady loop to project tempo</summary>
        <p>Count quarter notes in the source. Fit replaces the draft and groove with anchors at tempo changes. Pitch settings stay the same. Render to preview.</p>
        <label>Quarter notes in source
          <input className={field} type="number" inputMode="decimal" min="0.25" max="256" step="0.25" value={beats}
            onChange={e=>setBeats(e.target.value)}/>
        </label>
        <button type="button" className="choice" onClick={fit}>Fit project tempo</button>
      </details>
      <details>
        <summary className="min-h-11 cursor-pointer">Detection and quantize settings</summary>
        <div className="grid min-w-0 gap-2">
          <div className="grid grid-cols-2 gap-2">
            <label>Threshold (dBFS)<input className={field} type="number" min="-72" max="0"
              value={threshold} onChange={e=>setThreshold(e.target.value)}/></label>
            <label>Attack gap (ms)<input className={field} type="number" min="100" max="1000"
              value={spacing} onChange={e=>setSpacing(e.target.value)}/></label>
          </div>
          <label>Warp grid
            <select className={field} disabled={!!groove} value={grid} onChange={e=>division(Number(e.target.value))}>
              <option value="1">Quarter note</option>
              <option value="0.5">Eighth note</option>
              <option value={1/3}>Eighth-note triplet</option>
              <option value="0.25">Sixteenth note</option>
            </select>
          </label>
          <label>Strength · {strength}%
            <input type="range" className="h-11 w-full" value={strength} min="1" max="100" onChange={e=>amount(+e.target.value)}/>
          </label>
          <label>Swing · {swing}%
            <input type="range" className="h-11 w-full" value={swing} min="0" max="100" onChange={e=>delay(+e.target.value)}/>
          </label>
          <label>Load desktop groove
            <input type="file" accept=".json,.osgroove" className={field} onChange={e=>{
              const file=e.target.files?.[0]
              e.target.value=''
              if (file) void exchange(file)
            }}/>
          </label>
          {groove ? <>
            <p className="break-all">{groove.name} · {groove.offsets.length} steps · {+groove.gridBeats.toFixed(4)} beats per step. Audio uses timing only.</p>
            <button type="button" className="action secondary" onClick={()=>{selectGroove(undefined);edit(draft)}}>Clear groove</button>
          </> : <>
            <label>Groove steps<input type="number" min={2} max={64} value={steps}
              onChange={e=>setSteps(e.target.value)} className={field}/></label>
            <button type="button" className="action secondary" disabled={!!issue||!draft.points.length}
              onClick={()=>void exchange()}>Export anchor groove</button>
          </>}
          <p>Snap interior targets to the project tempo grid. Both edges stay fixed.</p>
          <button type="button" className="action secondary" disabled={!!issue||!draft.points.length} onClick={snap}>
            Quantize anchors
          </button>
        </div>
      </details>
      <p>Preview plays the isolated audio before gain and fades. Apply prints the result. The muted original keeps your anchors, pitch shift and loaded groove for later recall.</p>
      {print ? <>
        <div className="flex flex-wrap gap-2">
          {(['original','warp'] as const).map(what=><button key={what} type="button" className="action secondary"
            aria-pressed={playing===what} onClick={()=>void listen(what)}>
            {playing===what?'Stop':'Preview'} {what}</button>)}
        </div>
        <button type="button" className="action primary" onClick={()=>void run('save')}>Apply warp</button>
      </> : <button type="button" className="action primary" disabled={!!issue} onClick={()=>void run('render')}>Render warp</button>}
    </fieldset>
    {busy && <p role="status">{saving?'Saving…':'Processing '+progress+'%'}</p>}
    {busy && !saving && <button type="button" className="action secondary" onClick={()=>job.current?.abort()}>Cancel processing</button>}
    {(issue||error) && <p role="alert" className="text-red-300">{issue||error}</p>}
  </div>
}

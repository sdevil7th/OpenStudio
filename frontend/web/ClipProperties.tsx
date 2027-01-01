import { LayersPanel } from './LayersPanel'
import { WarpEditor } from './warp/WarpEditor'
import { useEffect, useRef, useState } from 'react'
import { RATE, type Clip, type Media, type Session, type Track } from './session'
import type { Snapshot } from './library'
import { detectTransients, normalizeAudio, reverseAudio, splitAtTransients, type ClipTask } from './clipAudio'
import { FadeCurves } from './FadeCurves'
import { levelFor, partners, setLevel } from './clipLevel'
import { asFields, editTiming, parseTiming, slipWindow, sourceLength, type Units } from './clipTiming'
import { rangeSeconds } from './stream/range'

export function ClipProperties({ doc, media, download, budget, clip, playhead=clip.start, save, browseLanes }: {
  browseLanes(track:Track,id?:string):void
  download(blob:Blob,name:string):void|Promise<void>
  doc:Session; media:Media; budget:number; clip:Clip; playhead?:number; save(next:Snapshot, reason:string,selectedLayer?:string):Promise<void>
}) {
  const initial=levelFor(clip)
  const [name,rename]=useState(clip.name)
  const [gain,change]=useState(initial.gain)
  const [muted,mute]=useState(initial.muted)
  const [fadeIn,attack]=useState(String(initial.fadeIn*1000/RATE))
  const [fadeOut,release]=useState(String(initial.fadeOut*1000/RATE))
  const [anchor,reset]=useState(initial.skip!==0 || initial.span!==clip.length)
  const [partner,choose]=useState('')
  const [shapes,setShapes]=useState({attack:initial.fadeInShape??0,release:initial.fadeOutShape??0,incoming:0,linked:true})
  const [error,fail]=useState('')
  const targets=partners(doc,clip)
  const [operation,chooseOperation]=useState('properties')
  const [units,setUnits]=useState<Units>('seconds')
  const [fields,setFields]=useState(()=>asFields(clip,'seconds'))
  const [moveFades,setMoveFades]=useState(false)
  const timing=operation==='timing'
  let available=0, sourceError=''
  if (timing) {
    try { available=sourceLength(media,clip) }
    catch (e) { sourceError=e instanceof Error ? e.message : 'The source is unavailable.' }
  }
  function switchUnits(next:Units) {
    try {
      setFields(asFields(parseTiming(fields,units),next))
      setUnits(next)
      fail('')
    } catch (e) { fail(e instanceof Error ? e.message : 'Check the clip times.') }
  }
  const [target,setTarget]=useState('-1')
  const [threshold,setThreshold]=useState('-28')
  const [spacing,setSpacing]=useState('80')
  const [cuts,setCuts]=useState<number[]>()
  const [progress,setProgress]=useState<number>()
  const [saving,setSaving]=useState(false)
  const work=useRef<AbortController | null>(null)
  useEffect(()=>()=>work.current?.abort(),[])
  const busy=progress!==undefined || saving

  async function run(preview=false) {
    if (work.current) return
    const job = new AbortController()
    work.current=job
    fail('')
    setProgress(0)
    const task:ClipTask={signal:job.signal,progress:setProgress}
    const number=(value:string)=>value.trim() ? Number(value) : NaN
    const frames=(ms:string)=>{
      if (!ms.trim() || !Number.isFinite(+ms) || +ms<0) throw Error('Enter a valid fade time.')
      return Math.round(+ms*RATE/1000)
    }
    try {
      if (timing) {
        const values=parseTiming(fields,units)
        if (values.start===clip.start && values.offset===clip.offset && values.length===clip.length)
          throw Error('Change the position, source offset or length first.')
        const next=editTiming({doc,media},clip,values,moveFades)
        setSaving(true)
        await save(next,'clip timing')
        return
      }
      if (preview) {
        setCuts(undefined)
        setCuts(await detectTransients({doc,media},clip.id,number(threshold),number(spacing),task))
        return
      }
      const level=anchor ? {...initial,gain,muted} : {
        fadeInShape:shapes.attack,fadeOutShape:shapes.release,
        gain,muted,skip:0,span:clip.length,fadeIn:frames(fadeIn),fadeOut:partner?0:frames(fadeOut),
      }
      if (level.fadeIn+level.fadeOut>level.span) throw Error('The two fades exceed the clip duration.')
      const changed={doc:setLevel(doc,clip,name,level,partner,shapes.linked?shapes.release:shapes.incoming),media}
      let next=changed, reason='clip properties'
      if (operation==='reverse') {
        next=await reverseAudio(changed,clip.id,budget,task)
        reason='reverse audio'
      } else if (operation==='normalize') {
        next=await normalizeAudio(changed,clip.id,number(target),budget,task)
        reason='normalize audio'
      } else if (operation==='split') {
        next=splitAtTransients(changed,clip.id,cuts ?? [])
        reason='split at transients'
      }
      job.signal.throwIfAborted()
      setSaving(true)
      await save(next,reason)
    } catch (e) {
      if (!job.signal.aborted) fail(e instanceof Error ? e.message : 'Check the clip settings.')
    } finally {
      work.current=null
      setSaving(false)
      setProgress(undefined)
    }
  }
  const field='min-h-11 min-w-0 w-full rounded border border-neutral-700 bg-neutral-950 px-3 text-sm'
  const action=<label>Audio edit
    <select className={field} value={operation} onChange={e=>{chooseOperation(e.target.value);fail('')}}>
      <option value="properties">Clip properties only</option>
      <option value="layers">Track layers</option>
      <option value="timing">Position, source offset and length</option>
      <option value="warp">Time stretch and warp</option>
      <option value="reverse">Reverse audio</option>
      <option value="normalize">Peak normalize</option>
      <option value="split">Split at transients</option>
    </select>
  </label>
  if (operation==='layers') return <LayersPanel {...{doc,media,playhead,clip,save,action,field,browseLanes}}/>
  if (operation==='warp') return <WarpEditor download={download} doc={doc} media={media} budget={budget} clip={clip} save={save} action={action}/>
  return <form className="grid min-w-0 grid-cols-1 gap-3 text-sm" data-saving={busy} onSubmit={e=>{e.preventDefault();void run()}}>
    <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-3">
      {action}
      {operation==='reverse' && <p>Reverses this slice and keeps the fades in place. A muted track keeps the original audio and its edits.</p>}
      {operation==='normalize' && <>
        <label>Peak target (dBFS)
          <input className={field} type="number" min="-24" max="0" step="any" required
            value={target} onChange={e=>setTarget(e.target.value)}/>
        </label>
        <p>Sets clip gain using the highest sample across both channels after fades, before track mixing. Gains over 200% print a new clip and keep the original on a muted track.</p>
      </>}
      {operation==='split' && <>
        <div className="grid grid-cols-2 gap-2">
          <label>Threshold (dBFS)
            <input className={field} type="number" min="-72" max="0" step="any" required
              value={threshold} onChange={e=>{setThreshold(e.target.value);setCuts(undefined)}}/>
          </label>
          <label>Spacing (ms)
            <input className={field} type="number" min="10" max="1000" step="any" required
              value={spacing} onChange={e=>{setSpacing(e.target.value);setCuts(undefined)}}/>
          </label>
        </div>
        <p>Detect attacks in the source before clip fades and gain. Raise the threshold or spacing to reduce the number of cuts.</p>
        <button className="action secondary" type="button" onClick={()=>void run(true)}>Find transients</button>
        {cuts && <p role="status">{cuts.length ? cuts.length+(cuts.length===1 ? ' cut · ' : ' cuts · ')+(cuts.length+1)+' clips' :
          'No cuts found. Try a lower threshold or shorter spacing.'}</p>}
        {!!cuts?.length && <details>
          <summary className="min-h-11 cursor-pointer">Cut times from clip start</summary>
          <ol className="max-h-32 overflow-auto tabular-nums">
            {cuts.map(frame=><li key={frame}>{(frame*1000/RATE).toFixed(2)} ms</li>)}
          </ol>
        </details>}
      </>}
      {timing ? <>
        <p>Changes only the selected clip’s timing. All source audio is retained.</p>
        <label>Time units
          <select className={field} value={units} onChange={e=>switchUnits(e.target.value as Units)}>
            <option value="seconds">Seconds</option>
            <option value="frames">Sample frames · 48 kHz</option>
          </select>
        </label>
        {([['start','Position'],['offset','Source offset'],['length','Length']] as const).map(([key,title])=>
          <label key={key}>{title} ({units})
            <input className={field+' font-mono'} type="number" step={units==='frames'?'1':'any'}
              required min="0" value={fields[key]} onChange={e=>{setFields({...fields,[key]:e.target.value});fail('')}}/>
          </label>)}
        {sourceError ? <p role="alert" className="text-red-300">{sourceError}</p> :
          <p>{clip.processing?'Print length':'Source length'} · {available} frames ({rangeSeconds(available)} s).
            Position starts on the timeline. Source offset starts inside the audio file.</p>}
        <button type="button" className="action secondary" disabled={!!sourceError} onClick={()=>{
          setFields({...asFields({start:0,offset:0,length:available},units),start:fields.start});fail('')
        }}>Use full source at this position</button>
        {!!(initial.fadeIn || initial.fadeOut) && <>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={moveFades} onChange={e=>{setMoveFades(e.target.checked);fail('')}}/>
            Move fades to the new edges
          </label>
          <p>Trimming preserves the original fade positions. Changing the source offset without resizing keeps the fades in place.</p>
        </>}
        <button type="button" className="action secondary"
          onClick={()=>{setFields(asFields(clip,units));setMoveFades(false);fail('')}}>Reset times</button>
      </> : <>
        <label>Clip name<input value={name} maxLength={100} className={field} onChange={e=>rename(e.target.value)}/></label>
        <label className="flex items-center gap-2">Clip gain
          <input className="h-11 min-w-0 flex-1" aria-label="Clip gain" disabled={operation==='normalize'} type="range" min="0" max="200"
            value={Math.round(gain*100)} onChange={e=>change(e.target.valueAsNumber/100)}/>
          <output className="w-14 text-right font-mono">{Math.round(gain*100)}%</output>
        </label>
        <button className="action secondary" type="button" aria-pressed={muted} onClick={()=>mute(!muted)}>
          {muted?'Unmute clip':'Mute clip'}</button>
        <p>Duration {(1000*clip.length/RATE).toFixed(2)} ms</p>
        {anchor ? <>
          <p>This slice keeps the original fades through its cut points.</p>
          <button type="button" className="action secondary" onClick={()=>{reset(false);attack('0');release('0')}}>
            Reset fades for this slice</button>
        </> : <>
          <div className="grid grid-cols-2 gap-2">
            <label>Fade in (ms)<input type="number" step="any" min="0" value={fadeIn}
              onChange={e=>attack(e.target.value)} className={field}/></label>
            <label>Fade out (ms)<input type="number" step="any" min="0" value={partner ?
              String(((targets.find(t=>t.clip.id===partner)?.overlap ?? 1)-1)*1000/RATE) : fadeOut}
              disabled={!!partner} onChange={e=>release(e.target.value)} className={field}/></label>
          </div>
          {targets.length>0 && <label className="min-w-0">Crossfade into
            <select className={field} value={partner} onChange={e=>choose(e.target.value)}>
              <option value="">None</option>
              {targets.map(t=><option key={t.clip.id} value={t.clip.id}>{t.track.name} · {t.clip.name}{t.track.layers && ' · '+rangeSeconds(t.clip.start)+' s · '+(t.track.clips.indexOf(t.clip)+1)}</option>)}
            </select>
          </label>}
          <FadeCurves value={shapes} onChange={setShapes} paired={!!partner} field={field}/>
          <p>{partner ? 'Replaces this fade out and the next fade in across their overlap. Check both channel mutes.' :
            'Overlap the end with another clip to crossfade. Use Track layers for same-track overlaps.'}</p>
        </>}
      </>}
      <button type="submit" className="action primary" disabled={!!sourceError || (operation==='split' && !cuts?.length)}>
        {timing ? 'Apply clip timing' : operation==='reverse' ? 'Apply reverse' : operation==='normalize' ? 'Apply normalization' :
          operation==='split' ? 'Apply transient split' : 'Apply clip properties'}
      </button>
    </fieldset>
    {busy && <p role="status">{saving ? 'Saving…' : 'Processing '+progress+'%'}</p>}
    {busy && !saving && <button type="button" className="action secondary" onClick={()=>work.current?.abort()}>Cancel processing</button>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </form>
}

// The primary clip supplies the numeric source position. Every selected
// member slips by the same delta in a single edit, even across channels.
export function SlipSource({state,ids,linked,clip,busy,close,commit}:{
  state:Snapshot;ids:ReadonlySet<string>;linked:boolean;clip:Clip;busy:boolean
  close():void;commit(delta:number):Promise<void>
}){
  const [base]=useState(()=>{
    try{return {state,ids,linked,clip,bounds:slipWindow(state,ids,clip.id,linked)}}
    catch(error){return {state,ids,linked,clip,error:error instanceof Error?error.message:'Select an audio clip.'}}
  })
  const [field,write]=useState(String(clip.offset))
  const [issue,report]=useState('')
  if(base.state!==state||base.ids!==ids||base.linked!==linked||base.clip!==clip)
    return <p role="alert">The selection changed. Reopen Slip audio.</p>
  if(!base.bounds)return <p role="alert">{base.error}</p>
  const bounds=base.bounds
  const low=clip.offset+bounds.min,high=clip.offset+bounds.max
  const value=/^\d{1,10}$/.test(field)?Number(field):NaN
  const valid=value>=low&&value<=high
  const current=valid?value:clip.offset
  const amount=current-clip.offset
  function set(value:number){write(String(Math.max(low,Math.min(value,high))));report('')}
  async function apply(){
    if(busy||!valid||!amount)return
    try{await commit(amount)}catch(error){report(error instanceof Error?error.message:'Could not slip audio.')}
  }
  return <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]">
    <p><strong><bdi>{clip.name}</bdi></strong> · {bounds.ids.size} {bounds.ids.size===1?'clip':'clips together'}</p>
    <p>Choose which part of the source plays. Clip edges, fades and track automation stay in place.</p>
    {bounds.ids.size>1&&<p>Each source moves by the same number of frames. The shortest handles limit the range.</p>}
    <label className="grid gap-1">Source position (frames)
      <input className="choice min-w-0 w-full tabular-nums" maxLength={10} inputMode="numeric" value={field}
        aria-invalid={!valid} aria-describedby="slip-bounds" onChange={e=>{write(e.target.value);report('')}}/>
    </label>
    <p id="slip-bounds" className="tabular-nums text-zinc-300">Available · {low}–{high} frames at {RATE} Hz</p>
    <input type="range" min={low} max={high} step={1} value={current}
      className="h-11 min-w-0 w-full accent-sky-400" aria-label="Adjust source position"
      aria-valuetext={current+' frames'} onChange={e=>set(Number(e.target.value))}/>
    {valid?<p className="tabular-nums">Start · {rangeSeconds(current)} s · {amount>0?'+':''}{amount} frames</p>
      :<p role="alert">Enter a whole frame in the available range.</p>}
    <div className="grid grid-cols-2 gap-2">
      {[-1,1,-RATE/100,RATE/100].map(step=><button key={step} className="action secondary min-h-11"
        disabled={!valid||(step<0?current===low:current===high)} onClick={()=>set(current+step)}>
        {step<0?'Earlier':'Later'} {Math.abs(step)===1?'1 frame':'10 ms'}
      </button>)}
    </div>
    {issue&&<p role="alert">{issue}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="action secondary" onClick={()=>set(clip.offset)}>Reset</button>
      <button className="action secondary" onClick={close}>Cancel</button>
      <button className="action primary grow" disabled={!valid||!amount} onClick={()=>void apply()}>Apply slip</button>
    </div>
  </fieldset>
}

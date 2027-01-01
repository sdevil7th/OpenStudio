import { useEffect, useRef, useState } from 'react'
import { AudioLines, FileDown } from 'lucide-react'
import type { StemCheckpoint } from './deviceStems/checkpoint'
import { DeviceStems } from './deviceStems/DeviceStems'
import { PairJob } from './PairJob'
import { NoteDetection } from './transcribe/NoteDetection'
import type { Snapshot } from './library'
import { type Clip, clock, RATE } from './session'
import { excerpt, readStems, stemRoom, stemWindow, type StemReview } from './stems'
import { localStems, roomForLocal } from './transcribe/localStems'
import { StemPicker } from './transcribe/StemPicker'
import { pitchName,type Pattern } from './instruments/pattern'

const seconds=(frames:number)=>String(+((frames/RATE).toFixed(9)))
const frames=(value:string)=>value.trim() ? Math.round(Number(value)*RATE) : NaN

export function Analysis({ current, clip, notes, insert, insertNotes, save, budget, range }: {
  range?:{from:number;to:number;mode?:'edit'|'loop'|'punch'}
  insertNotes(next: Snapshot, selected: string): Promise<void>
  budget?: number; current: Snapshot; clip: Clip; notes(pattern: Pattern): void; insert(next: Snapshot, id: string): Promise<void>
  save(blob: Blob, name: string): void | Promise<void>
}) {
  const [message, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [pause,setPause] = useState<AbortController|'requested'>()
  const [nc, setNC] = useState(false)
  const [detecting, working] = useState(false)
  const [low,setLow]=useState(21),[high,setHigh]=useState(52),[partials,setPartials]=useState(8)
  const [checkpoint,saveProgress]=useState<StemCheckpoint>()
  const [result,review] = useState<StemReview>()
  const life = useRef<AbortController | null>(null)
  const [start,setStart]=useState('0')
  const [end,setEnd]=useState(()=>seconds(clip.length))
  const [dry,setDry]=useState(false)
  const from=frames(start), to=frames(end)
  const overlapFrom=range ? Math.max(0,range.from-clip.start) : 0
  const overlapTo=range ? Math.min(clip.length,range.to-clip.start) : 0
  let selected:ReturnType<typeof stemWindow> | undefined, problem=''
  try { selected=stemWindow(current,clip,from,to,dry) }
  catch (e) { problem=e instanceof Error ? e.message : 'Check the selected source and range.' }
  const input=selected?.current ?? current, slice=selected?.clip ?? clip
  const { maxFrames, reason } = stemRoom(input,slice,budget,1,false,2)
  const { bytes, reason:all } = stemRoom(input,slice,budget)
  const ready = !!selected && !reason
  const local = roomForLocal(input,slice,budget)
  const reviewSlice=(next:StemReview)=>review({...next,original:clip,dry})
  const field='block min-h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-950 px-2 text-sm'
  useEffect(() => () => life.current?.abort(), [])
  async function run(fn: (signal: AbortSignal, allowPause:(controller?:AbortController)=>void) => Promise<void>) {
    if (life.current) return
    const owner = life.current = new AbortController()
    report('Preparing audio…')
    setBusy(true)
    try { await fn(owner.signal,setPause); report('') }
    catch (e) { report(owner.signal.aborted ? 'Cancelled. No tracks changed.' : e instanceof Error ? e.message : 'Processing failed.') }
    finally { life.current = null; setBusy(false); setPause(undefined) }
  }
  const work = (signal: AbortSignal, status: string) => ({
    signal, budget, partial:true, progress: (p: number) => report(status + ' · ' + Math.round(100 * p) + '%'),
  })
  return <div className="text-sm leading-relaxed">
    <p className="truncate text-sky-300">{clip.name} · {clock(clip.length)}</p>
    {result && <p data-close-guard tabIndex={-1} className="my-2 text-amber-200">Add the selected tracks or discard the results before closing Audio tools.</p>}
    {result && <StemPicker {...{current,result,budget,insert}} dismiss={()=>{review(undefined);report('Kept this project unchanged.')}}/>}
    {busy && <div className="flex flex-wrap items-center gap-2 py-2">
      <p data-close-guard tabIndex={-1} className="w-full text-amber-200">Finish or cancel the job before closing Audio tools.</p>
      <span role="status" className="text-sky-300">{message}</span>
      {pause && (pause==='requested'
        ? <span role="status" className="text-sm">Pausing after this window. Keep Studio visible.</span>
        : <button className="action secondary" onClick={()=>{pause.abort();setPause('requested')}}>Pause after window</button>)}
      <button className="action secondary" onClick={()=>life.current?.abort()}>Cancel job</button>
    </div>}
    <fieldset className="min-w-0" hidden={!!result || busy} disabled={busy || !!result}>
    {checkpoint&&<p className="my-2 text-amber-200">Local stems paused. Resume or discard progress under AI stems on this device to unlock other tools.</p>}
    <fieldset className="min-w-0" disabled={!!checkpoint}>
    <NoteDetection inactive={busy||!!checkpoint||!!result} save={save} key={clip.id} current={current} clip={clip} budget={budget} notes={notes} insert={insertNotes} working={working}/>
    <fieldset disabled={detecting} className="min-w-0">
    {message && <p className="my-2 text-amber-200" role="status">{message}</p>}
    <h3 className="mt-4 border-t border-zinc-700 pt-3 font-semibold">Stem selection</h3>
    <p className="text-xs text-zinc-400">Set times from the start of the clip. This range applies only to separation. Stem inputs exclude clip gain, fades and track mixing.</p>
    {clip.processing && <label className="mt-2 block">Separation source
      <select className={field} value={dry?'dry':'print'} onChange={e=>{setDry(e.target.value==='dry');report('')}}>
        <option value="print">Current rack print</option>
        <option value="dry">Original before rack</option>
      </select>
    </label>}
    <div className="mt-2 grid grid-cols-2 gap-2">
      <label>Stem start (s)
        <input type="number" inputMode="decimal" min="0" step="any" max={seconds(clip.length)} className={field}
          value={start} onChange={e=>{setStart(e.target.value);report('')}}/>
      </label>
      <label>Stem end (s)
        <input type="number" inputMode="decimal" min="0" step="any" max={seconds(clip.length)} className={field}
          value={end} onChange={e=>{setEnd(e.target.value);report('')}}/>
      </label>
    </div>
    <div className="my-2 flex flex-wrap gap-2">
      <button className="action secondary" onClick={()=>{setStart('0');setEnd(seconds(clip.length));report('')}}>Whole clip</button>
      {range && <button disabled={overlapTo<=overlapFrom} className="action secondary" onClick={()=>{
        setStart(seconds(overlapFrom));setEnd(seconds(overlapTo));report('')
      }}>{range?.mode==='edit'?'Use edit selection overlap':'Use loop or punch overlap'}</button>}
    </div>
    {problem ? <p role="alert" className="text-amber-200">{problem}</p> :
      <p className="text-xs text-sky-300">Timeline {clock(slice.start)} – {clock(slice.start+slice.length)} · {slice.length} frames</p>}
    <h3 className="mt-4 border-t border-zinc-700 pt-3 font-semibold">Separate on this device</h3>
    <p className="text-zinc-400">Split sustained sounds and percussive attacks using local signal processing. No AI model or upload. Review both parts before adding tracks.</p>
    {local.reason && <p className="text-amber-200">{local.reason}</p>}
    <button className="choice" disabled={!selected || !!local.reason} onClick={()=>void run(async signal=>{
      const split = await localStems(input,slice,work(signal,'Separating on this device'))
      signal.throwIfAborted()
      reviewSlice(split)
    })}><AudioLines size={17}/> Separate harmonic &amp; percussive</button>
    <details className="mt-3 border-y border-zinc-700 pb-2">
      <summary className="cursor-pointer py-3 font-semibold">Separate by note range · Basic Pitch</summary>
      <p className="mb-3 text-xs leading-5 text-zinc-400">On this device, detect notes and isolate their frequencies and harmonics. Review the selected notes and the remainder. Instruments sharing notes can bleed through.</p>
      <div className="mb-3 flex flex-wrap gap-2">
        {[[21,52,'Low'],[53,71,'Middle'],[72,108,'High']].map(([a,b,label])=>
          <button key={label} className="action secondary flex-1" onClick={()=>{setLow(+a);setHigh(+b)}}>{label}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[low,high].map((value,i)=><label key={i}>{i?'Highest note':'Lowest note'}
          <select className={field} value={value} onChange={e=>(i?setHigh:setLow)(+e.target.value)}>
            {Array.from({length:88},(_,k)=><option key={k} value={k+21}>{pitchName(k+21,false)} · {k+21}</option>)}
          </select>
        </label>)}
      </div>
      <label className="my-2 flex min-h-11 items-center gap-2">Harmonics
        <input className="min-w-0 flex-1" type="range" min={1} max={16} step={1} value={partials}
          onChange={e=>setPartials(e.target.valueAsNumber)}/>
        <output className="w-5 text-right font-mono">{partials}</output>
      </label>
      {low>high && <p className="mb-2 text-xs text-amber-300">Choose a highest note at or above the lowest note.</p>}
      <button className="action primary w-full" disabled={!selected || !!local.reason || low>high}
        onClick={()=>void run(async signal=>{
          const split=await localStems(input,slice,work(signal,'Separating notes locally'),{low,high,partials})
          signal.throwIfAborted()
          reviewSlice(split)
        })}>Separate selected notes</button>
    </details>
    </fieldset>
    </fieldset>
    <fieldset disabled={detecting} className="min-w-0">
    <DeviceStems original={clip} dry={dry} recall={(from,to,dry)=>{
      setStart(seconds(from));setEnd(seconds(to));setDry(dry);report('')
    }} saved={checkpoint} save={saveProgress} current={input} clip={slice} busy={busy} unavailable={problem||reason} budget={budget} review={reviewSlice} progress={report} run={run}/>
    </fieldset>
    <fieldset className="min-w-0" disabled={detecting||!!checkpoint}>
    <h3 className="mt-4 border-t border-zinc-700 pt-3 font-semibold">AI stems · paired desktop</h3>
    <p className="text-zinc-400">BS-RoFormer SW returns six groups. DeFormer S and M can return six groups or twelve separate tracks. Processing stays on your paired desktop.</p>
    <p className={ready ? 'text-zinc-400' : 'text-amber-200'}>
      {reason && reason + ' '}Available length · {clock(maxFrames)}
      {ready && (all ? ' · Choose fewer tracks when reviewing.' : ' · Six groups ' + Math.ceil(bytes / 1048576) + ' MiB · Twelve tracks ' + Math.ceil(bytes / 524288) + ' MiB')}
    </p>
    <button className="choice" disabled={!ready} onClick={() => void run(async signal => {
      const file = await excerpt(input, slice, work(signal, 'Preparing selection'))
      signal.throwIfAborted()
      await save(file, 'take.wav')
      report('')
    })}><FileDown size={17}/> Save selection · WAV</button>
    <details className="mt-2 text-xs text-zinc-400">
      <summary className="cursor-pointer py-2">Desktop helper & optional model</summary>
      <code className="block select-text break-words">python3 -B tools/platform/separate.py --input take.wav --output take.osstems --model bs-roformer-sw --model-rights</code>
      <p className="mt-2">Requires an installed desktop runtime and local model files. DeFormer by Meta · Noncommercial use only · CC BY-NC 4.0</p>
      <span className="select-text">https://creativecommons.org/licenses/by-nc/4.0/</span>
      <label className="mt-2 flex items-center gap-2"><input type="checkbox" className="size-5" checked={nc}
        onChange={e => setNC(e.target.checked)}/> I confirm noncommercial use for DeFormer.</label>
      {nc && <p className="mt-2">For DeFormer use <code>--model deformer-s --noncommercial</code> or <code>--model deformer-m --noncommercial</code> in place of the BS options. Add <code>--individual</code> to keep twelve separate tracks.</p>}
      {nc && <code className="block select-text break-words">--model deformer-s --noncommercial --models-dir /path/to/pack --deformer-adapter /path/to/deformer_adapter.py</code>}
    </details>
    <PairJob key={[clip.id,from,to,dry].join('/')} current={input} clip={slice} ready={ready} nc={nc} budget={budget} review={reviewSlice} save={save} run={run} progress={report}/>
    <label className="choice cursor-pointer"><AudioLines size={18}/> Add desktop result · .osstems
      <input disabled={!ready} className="sr-only" aria-label="Select desktop stems" type="file" onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void run(async signal => {
          const next = await readStems(input, slice, file, nc, work(signal, 'Checking stems'))
          signal.throwIfAborted()
          reviewSlice(next)
        })
      }}/>
    </label>
    <p className="mt-2 text-xs text-zinc-400">Only use trusted files. Review the verified stems, select tracks and choose whether to mute the original selection.</p>
    </fieldset>
    </fieldset>
  </div>
}

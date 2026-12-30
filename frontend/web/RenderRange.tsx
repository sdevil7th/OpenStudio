import { useState } from 'react'
import { AudioLines, FileArchive } from 'lucide-react'
import { clock, end, RATE, type Session } from './session'
import { outputRates, type OutputRate } from './render/rate'
import { defaults, plan, regions, stemClips, type RenderOptions, type Source, type Cell } from './render/plan'
import { OutputPresets } from './render/OutputPresets'
import { Matrix } from './render/Matrix'
import { rangeSeconds, type Span } from './stream/range'

const field = 'block h-11 w-full min-w-0 truncate rounded border border-neutral-700 bg-neutral-800 px-2 text-sm'

export function RenderRange({ doc, selection, timeSelection, transport, selected, save, queue, expanded }: {
  expanded?: boolean
  doc: Session
  selection?: Span
  timeSelection: boolean|'edit'
  transport?: import('./stream/range').Range
  selected: string[]
  queue?(span:Span|undefined,options:RenderOptions):void
  save(span?: Span, options?: RenderOptions): void
}) {
  const [key, choose] = useState('')
  const [source, chooseSource] = useState<Source>('master')
  const [codec,setCodec] = useState<'wav'|'flac'|'aiff'>('wav')
  const format = codec.toUpperCase()
  const [rate,setRate]=useState<OutputRate>(48000)
  const [depth, setDepth] = useState(defaults.depth)
  const [channels, setChannels] = useState(defaults.channels)
  const [normalize, setNormalize] = useState(false)
  const [target, setTarget] = useState('-1')
  const [dither, setDither] = useState(false)
  const duration = end(doc)
  const [cells, setCells] = useState<Cell[]>([])
  const [start, setStart] = useState('0')
  const [stop, setStop] = useState(rangeSeconds(duration))
  const named = regions(doc)
  const choices: { id: string; name: string; span: Span }[] = []
  if (selection && selection.to <= duration) {
    choices.push({ id: 'selection', name: expanded ? 'Time selection' : timeSelection==='edit' ? 'Edit selection' : timeSelection ? 'Loop or punch range' : 'Selected clip bounds', span: selection })
    if (transport && transport.to<=duration) choices.push({id:'transport',name:transport.mode==='loop'?'Playback loop':'Punch range',span:transport})
  }
  for (const region of named) {
    choices.push({ id: 'region-' + region.id, name: 'Region · ' + region.name, span: region.span })
  }
  const hasRange = !!choices.length
  choices.push({ id: 'all', name: 'Entire session', span: { from: 0, to: duration } })
  const asFrame = (value: string) => value.trim() ? Math.round(Number(value) * RATE) : NaN
  const interval = choices.find(c => c.id === key) ?? choices[0]
  const usesInterval = source === 'master' || source === 'tracks'
  const range = !usesInterval ? undefined : key === 'custom' ? { from: asFrame(start), to: asFrame(stop) }
    : interval.id === 'all' ? undefined : interval.span
  const options: RenderOptions = { source, codec, rate, channels, depth, dither: dither && depth !== 32,
    selected: source === 'selected' ? selected : undefined, cells: source === 'matrix' ? cells : undefined,
    normalizeDb: normalize ? (target.trim() ? Number(target) : NaN) : undefined }
  let estimate: ReturnType<typeof plan> | undefined, warning = ''
  try { estimate = plan(doc, range, options) }
  catch (error) { warning = error instanceof Error ? error.message : 'Check the render settings.' }
  const first = estimate?.items[0]
  const silent = source === 'selected' && first && !doc.tracks.some(t =>
    stemClips(doc, t, first).some(c => first.ids?.has(c.id)))
  const description = {
    master: 'All audible tracks in this interval, with current mixer and automation settings.',
    selected: 'Only selected clips, from the first start to the last end. Overlapping unselected clips are excluded.',
    tracks: `A separate ${format} for each unmuted track with clips in this interval. Files share the same start and length.`,
    matrix: 'Choose a region and tick tracks. Switch regions to add more files to this ZIP.',
    regions: `One mix per named region inside the session. Extract the ZIP to access the ${format} files.`,
  }[source]

  return <details open={expanded} className="mb-3 border-y border-neutral-700 py-1 text-sm">
    <summary className="cursor-pointer py-3 font-medium">
      <span>Render settings</span>
      {hasRange && <span className="ml-2 text-xs text-zinc-400">Export a time range</span>}
    </summary>
    <div className="grid min-w-0 gap-2 pb-2">
      <OutputPresets output={options} apply={format => {
        setCodec(format.codec ?? 'wav')
        setRate(format.rate??48000)
        setChannels(format.channels)
        setDepth(format.depth)
        setDither(!!format.dither)
        setNormalize(format.normalizeDb !== undefined)
        setTarget(String(format.normalizeDb ?? -1))
      }}/>
      <label>Source
        <select className={field} aria-label="Render source" value={source}
          onChange={event => chooseSource(event.target.value as Source)}>
          <option value="master">Master mix</option>
          <option value="selected" disabled={!selected.length}>Selected clips only ({selected.length})</option>
          <option value="tracks">Track stems · ZIP</option>
          <option value="matrix" disabled={!named.length}>Region render matrix · ZIP</option>
          <option value="regions" disabled={!named.length}>Region mixes · ZIP ({named.length})</option>
        </select>
      </label>
      {usesInterval && <label>Bounds
        <select className={field} aria-label="Export interval" value={key === 'custom' ? key : interval.id} onChange={e => choose(e.target.value)}>
          {choices.map(c => <option value={c.id} key={c.id}>{c.name} · {clock(c.span.from)} – {clock(c.span.to)}</option>)}
          <option value="custom">Custom time range</option>
        </select>
      </label>}
      {usesInterval && key === 'custom' && <div className="grid grid-cols-2 gap-2">
        <label>Start (seconds)<input type="number" min={0} step="any" className={field} value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>End (seconds)<input type="number" min={0} step="any" className={field} value={stop} onChange={e => setStop(e.target.value)}/></label>
      </div>}
      <p className="leading-5 text-zinc-400">{description} {source !== 'master' && 'Mute, solo, automation and master settings apply.'}</p>
      {source === 'matrix' && <Matrix doc={doc} cells={cells} update={setCells}/>}
      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2">Audio format
          <select className={field} aria-label="Render format" value={codec} onChange={e => {
            const next = e.currentTarget.value
            if(next!=='wav' && next!=='flac' && next!=='aiff')return
            setCodec(next)
            if (next !== 'wav' && depth === 32) setDepth(24)
          }}>
            <option value="wav">WAV</option>
            <option value="flac">FLAC · lossless PCM</option>
            <option value="aiff">AIFF · uncompressed PCM</option>
          </select>
        </label>
        <label className="col-span-2">{format} sample rate
          <select className={field} value={rate} onChange={e=>setRate(Number(e.target.value) as OutputRate)}>
            {outputRates.map(n=><option key={n} value={n}>{n/1000} kHz{n===48000?' · project rate':''}</option>)}
          </select>
        </label>
        <label>Channels
          <select className={field} value={channels} onChange={e => setChannels(Number(e.target.value) as 1 | 2)}>
            <option value="2">Stereo</option><option value="1">Mono (L + R) / 2</option>
          </select>
        </label>
        <label>{format} depth
          <select className={field} value={depth} onChange={e => setDepth(Number(e.target.value) as RenderOptions['depth'])}>
            <option value="16">16-bit PCM</option><option value="24">24-bit PCM</option>{codec === 'wav' && <option value="32">32-bit float</option>}
          </select>
        </label>
      </div>
      {codec === 'flac' && <p className="text-zinc-400">FLAC preserves the selected 16-bit or 24-bit PCM. Use WAV for 32-bit float. Actual size depends on the signal.</p>}
      <div className="flex flex-wrap items-center gap-x-4">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={normalize} onChange={e => setNormalize(e.target.checked)}/>Normalize peak
        </label>
        {depth !== 32 && <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={dither} onChange={e => setDither(e.target.checked)}/>TPDF dither
        </label>}
      </div>
      {normalize && <>
        <label className="flex items-center justify-between gap-2">Sample peak (dBFS)
          <input className={field + ' max-w-24'} type="number" min="-24" max="0" step="0.1"
            value={target} onChange={e => setTarget(e.target.value)}/>
        </label>
        <p className="text-zinc-400">Two passes with a shared gain for all channels and files. Use −24 to 0 dBFS.</p>
      </>}
      {!normalize && depth === 32 && <p className="text-zinc-400">Float WAV retains peaks above 0 dBFS. Reduce playback level before listening.</p>}
      {silent && <p role="status" className="text-amber-300">The selection is silent. Check clip levels, mute, solo and master settings.</p>}
      {warning && <p role="alert" className="text-amber-300">{warning}</p>}
      {estimate && <p role="status" className="text-zinc-300">{estimate.items.length} {estimate.items.length === 1 ? 'file' : 'files'} · {rate/1000} kHz · {clock(estimate.frames)} total · {codec === 'flac' ? 'up to ' + (Math.ceil(estimate.bytes * 100 / 1048576) / 100).toFixed(2) : (estimate.bytes / 1048576).toFixed(2)} MiB</p>}
      <button className="action primary" disabled={!estimate} onClick={() => save(range, options)}>
        {estimate?.batch ? <FileArchive size={18}/> : <AudioLines size={18}/>}
        {source === 'matrix' ? 'Render matrix · ZIP' : source === 'selected' ? 'Render selection · ' + format : source === 'tracks' ? 'Render stems · ZIP'
          : source === 'regions' ? 'Render regions · ZIP' : range ? 'Range mix · ' + format : 'Render mix · ' + format}
      </button>
      {queue && <button className="action secondary" disabled={!estimate}
        onClick={()=>queue(range,options)}>Add to render queue</button>}
    </div>
  </details>
}

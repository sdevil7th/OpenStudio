import { useState } from 'react'
import { ChevronLeft, ChevronRight, MoveHorizontal, Plus, Trash2 } from 'lucide-react'
import { destinations, editLane, laneData } from './sendAutomation'
import { valueAt } from './mix'
import { movePoint, POINT_LIMIT, trimLane, type Lane } from './mixerAutomation'
import { rangeSeconds, type Span } from './stream/range'
import { clock, FRAME_LIMIT, type Point, type Track } from './session'

type Props = {
  track: Track; frame: number; duration: number; range?: Span
  patch(change: Partial<Track>, reason: string): void; seek(n: number): void
}

function Chart({ line, preview, pan, frame, range, duration, seek }: {
  line: Point[]; preview: Point[]; pan: boolean
} & Pick<Props, 'frame' | 'range' | 'duration' | 'seek'>) {
  const end = Math.max(1, duration, line.at(-1)?.frame ?? 0, frame)
  const x = (time: number) => time * 300 / end
  const y = (value: number) => 5 + (1 - value) * (pan ? 43 : 86)
  const polyline = (points: Point[]) => {
    const first = y(points[0]?.gain ?? (pan ? 0 : 1))
    const last = y(points.at(-1)?.gain ?? (pan ? 0 : 1))
    return ['0,' + first, ...points.map(p => x(p.frame) + ',' + y(p.gain)), '300,' + last].join(' ')
  }
  return <div className="lane-chart">
    <svg viewBox="0 0 300 96" preserveAspectRatio="none" aria-hidden="true">
      {range && <rect x={x(range.from)} y="0" width={x(range.to - range.from)} height="96" fill="#21476b"/>}
      <path d="M0 48h300M75 0v96M150 0v96M225 0v96" stroke="#46515a" strokeDasharray="3 3"/>
      <polyline points={polyline(line)} stroke="#64bdff" fill="none" strokeWidth="2"/>
      {line.map(p => <circle key={p.frame} cx={x(p.frame)} cy={y(p.gain)} r="3.2" fill="#b9e2ff"/>)}
      {preview !== line && <polyline points={polyline(preview)} fill="none" stroke="#ffc75c" strokeWidth="2"/>}
      <path d={'M' + x(frame) + ' 0v96'} stroke="#fff" strokeWidth="2"/>
    </svg>
    <input type="range" min={0} max={end} value={frame} aria-label="Seek in envelope" aria-valuetext={clock(frame)}
      onChange={e => seek(+e.target.value)}/>
  </div>
}

export function AutomationLane({ track, frame, range, duration, patch, seek }: Props) {
  const [lane, setLane] = useState<Lane>('automation')
  const [selection, select] = useState(false)
  const [draft, setDraft] = useState<{ frame: number; value: number; source: Track }>()
  const [trim, setTrim] = useState<{ source: Track; range?: Span; delta: number }>()
  const targets=destinations(track,true)
  const [target,setTarget]=useState<number>()
  const bus=targets.find(t=>t.bus===target)?.bus
  const line = laneData(track,lane,bus) ?? []
  const pan = lane === 'panLine'
  const write = draft?.frame === frame && draft.source === track ? draft.value :
    Math.round((line.length ? valueAt(line, frame) : pan ? 0 : 1) * 100)
  const replace = line.some(p => p.frame === frame)
  const canWrite = Number.isSafeInteger(frame) && frame >= 0 && frame <= FRAME_LIMIT
  const before = line.filter(p => p.frame < frame).at(-1)
  const after = line.find(p => p.frame > frame)
  const span = selection ? range : undefined
  const delta = trim?.source === track && trim.range === span ? trim.delta : 0
  const preview = trimLane(line, lane, delta, span)
  function edit(points: Point[], reason: string) {
    setTrim(undefined)
    setDraft(undefined)
    patch(editLane(track,lane,points,bus), bus===undefined?reason:reason+' on send '+(bus+1))
  }
  function writePoint() {
    const points = [...line.filter(p => p.frame !== frame), { frame, gain: write / 100 }]
    edit(points.sort((a, b) => a.frame - b.frame), 'write automation point')
  }
  return <>
    <h3>{pan ? 'Balance' : 'Volume'} automation{track.bypassAutomation ? ' · bypassed' : ''}</h3>
    {!!targets.length && <label className="group-destination">Target
      <select aria-label="Automation target" value={bus??'channel'} onChange={e=>{
        setTarget(e.target.value==='channel'?undefined:+e.target.value)
        setDraft(undefined)
        setTrim(undefined)
      }}>
        <option value="channel">Channel</option>
        {targets.map(t=><option key={t.bus} value={t.bus}>{t.label}</option>)}
      </select>
    </label>}
    {bus!==undefined && <p>Send {bus+1} follows these points at both taps. Removing a send keeps its points for reconnection.</p>}
    <select aria-label="Automation lane" value={lane} onChange={e => {
      setLane(e.target.value === 'panLine' ? 'panLine' : 'automation')
      setDraft(undefined)
      setTrim(undefined)
    }}>
      <option value="automation">Volume</option>
      <option value="panLine">Balance</option>
    </select>
    <div className="flex items-center justify-between">
      <button className="tool" aria-label="Previous envelope point" disabled={!before}
        onClick={() => before && seek(before.frame)}><ChevronLeft size={15}/></button>
      <span className="font-mono text-sky-300">{clock(frame)}</span>
      <span className="text-zinc-400">{line.length} / {POINT_LIMIT} points</span>
      <button className="tool" aria-label="Next envelope point" disabled={!after}
        onClick={() => after && seek(after.frame)}><ChevronRight size={15}/></button>
    </div>
    <Chart line={line} preview={preview.points} pan={pan} frame={frame} range={range} duration={duration} seek={seek}/>
    <label>{pan ? 'Position' : 'Gain'}<input type="range" min={pan ? -100 : 0} max={100} value={write}
      aria-label={pan ? 'Automation balance' : 'Automation gain'}
      onChange={e => setDraft({ frame, value: +e.target.value, source: track })}/><span>{write}%</span></label>
    <button className="action secondary w-full" onClick={writePoint}
      disabled={!canWrite || (!replace && line.length >= POINT_LIMIT)}>
      <Plus size={15}/>{replace ? 'Replace point' : 'Write point at playhead'}
    </button>
    <p>Drag the graph to seek. {pan ? 'Balance moves from left to right after channel balance.' :
      'Gain ramps between points, holds at each end and multiplies the fader.'}</p>
    {!!line.length && <>
      {range && <label className="group-destination">Trim
        <select aria-label="Trim scope" value={selection ? 'range' : 'all'}
          onChange={e => select(e.target.value === 'range')}>
          <option value="all">Whole lane</option>
          <option value="range">Selected range</option>
        </select>
      </label>}
      <label>Trim<input type="range" aria-label="Envelope trim" min={pan ? -200 : -100} max={pan ? 200 : 100}
        value={delta} onChange={e => setTrim({ source: track, range: span, delta: +e.target.value })}/><span>{delta > 0 ? '+' : ''}{delta}%</span></label>
      <div className="flex gap-2">
        <button className="action secondary flex-1" disabled={preview.points === line}
          onClick={() => edit(preview.points, 'trim automation')}>Apply trim</button>
        <button className="action secondary" disabled={!delta} onClick={() => setTrim(undefined)}>Reset trim</button>
      </div>
      <p>{preview.overflow ? 'Range boundaries need more points than this lane allows. Remove a point or trim the whole lane.' :
        'Trim adds or subtracts percentage points. The amber line previews the edit.'}
        {preview.limited && ' Values stop at the lane limits.'}</p>
      {line.map(p => <div key={p.frame} className="flex items-center border-b border-zinc-700">
        <button className="text-choice flex-1 justify-between font-mono" title={rangeSeconds(p.frame) + ' seconds'}
          onClick={() => seek(p.frame)}>
          {clock(p.frame)} <span>{Math.round(p.gain * 100)}%</span></button>
        <button className="tool" aria-label={'Move point at ' + clock(p.frame) + ' to playhead'}
          title="Move point to playhead" disabled={!canWrite || replace}
          onClick={() => edit(movePoint(line, p.frame, frame), 'move automation point')}><MoveHorizontal size={16}/></button>
        <button className="tool" aria-label={'Remove point at ' + clock(p.frame)}
          onClick={() => edit(line.filter(a => a !== p), 'remove automation point')}><Trash2 size={15}/></button>
      </div>)}
      <button className="text-choice mt-1" onClick={() => {
        if (confirm('Clear every point on this ' + (pan ? 'balance' : 'volume') + ' lane?')) edit([], 'clear automation lane')
      }}>Clear lane</button>
    </>}
  </>
}

import { useMemo, useRef, useState } from 'react'
import { NOTE_NAMES, SCALE_DISPLAY_NAMES } from '../../src/utils/pianoRollPitch'
import { PitchGraph } from './PitchGraph'
import { Bend } from './Bend'
import { correctPhrase, relativeTarget, scaleTarget } from './targets'
import { isDevice, names, type Chain, type Insert } from './chain'
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, Upload, Pencil } from 'lucide-react'
import { clock } from '../session'
import { label, type Note } from './pitch'
import { rackDefaults, type Rack } from './rack'
import notices from './nam-notices.txt?raw'
import { Slider } from './Slider'
import { DeviceControls } from './DeviceControls'
import { devices, type Device } from './devices'

export function RackPanel({ rack, update, chain, visible, device, reset, mono }: {
  rack: Rack; update: (rack: Rack) => void; chain: Chain; visible: Insert[]; mono: boolean
  device(key: Device, add: boolean): void; reset(): void
}) {
  const grid = useRef<HTMLDivElement>(null)
  function slider(key: keyof typeof rackDefaults, name: string, min: number, max: number, unit: string, step = 1) {
    return <Slider name={name} value={rack[key]} min={min} max={max} unit={unit}
      step={step} update={v => update({ ...rack, [key]: v })} />
  }
  const controls = {
    eq: <>
      {slider('bass', '100 Hz', -12, 12, ' dB')}
      {slider('mid', '1.2 kHz', -12, 12, ' dB')}
      {slider('treble', '7.5 kHz', -12, 12, ' dB')}
    </>,
    compressor: <>
      {slider('threshold', 'Threshold', -48, 0, ' dB')}
      {slider('ratio', 'Ratio', 1, 12, '∶1')}
      <p>5 ms attack · 90 ms release</p>
    </>,
    delay: <>
      {slider('delay', 'Send', 0, 80, '%')}
      {slider('time', 'Time', 40, 800, ' ms', 5)}
      {slider('feedback', 'Feedback', 0, 85, '%')}
    </>,
    room: <>
      {slider('room', 'Mix', 0, 80, '%')}
      {slider('decay', 'Decay', 0.2, 4, ' s', 0.1)}
    </>,
    output: slider('output', 'Rack output', -24, 12, ' dB'),
    amp: <p>Open NAM to manage the capture and levels.</p>,
    cabinet: <p>Open NAM to manage the impulse and mix.</p>,
  }
  return <>
    <div className="fx-add">
      {devices.map(key => <button key={key} aria-label={(rack[key] ? 'Edit ' : 'Add ') + names[key]}
        onClick={() => {
          if (!rack[key]) device(key,true)
          requestAnimationFrame(() => {
            const panel = grid.current?.querySelector<HTMLElement>('[data-slot="' + key + '"]')
            panel?.focus({preventScroll:true})
            panel?.scrollIntoView({block:'start'})
          })
        }}>
        {rack[key] ? <Pencil size={14}/> : <Plus size={14}/>}{names[key]}
      </button>)}
    </div>
    <p>Modulation includes Chorus, Flanger and Phaser.</p>
    <div className="fx-grid" ref={grid}>
      {visible.map((key, i) => <section key={key} tabIndex={-1} data-slot={key} aria-label={names[key]}>
        <h3>{String(i + 1).padStart(2, '0')} · {names[key]}{chain.bypassed.includes(key) && ' · Bypassed'}</h3>
        {isDevice(key) ? <DeviceControls device={key} rack={rack} mono={mono}
          update={change => update({ ...rack, ...change })} remove={() => device(key,false)}/> : controls[key]}
      </section>)}
    </div>
    <div className="fx-line">
      <button onClick={reset}><RotateCcw size={15} /> Reset rack</button>
    </div>
    <p>Effects end at the clip boundary. Reset rack also removes added effects.</p>
  </>
}

interface PitchProps {
  through:number
  extend(index:number):void
  notes: Note[] | null; frames: number; selected: number; strength: number
  analyze(): void; select(index: number, through?: number): void; tune(value: number): void; changeStrength(value: number): void
  root: number; scale: string; changeRoot(root: number): void; changeScale(scale: string): void
  snap(all: boolean): void
  edit(notes:Note[], index:number): void
}

function PhraseCorrection({notes,first,last,root,scale,apply}:{
  notes:Note[];first:number;last:number;root:number;scale:string
  apply(updated:Note[],index:number):void
}) {
  const [center,setCenter]=useState(100)
  const [drift,setDrift]=useState(50)
  const [adjust,enable]=useState(false)
  const [open,show]=useState(false)
  const next=useMemo(()=>open ? correctPhrase(notes,first,last,root,scale,center,adjust?drift:undefined) : notes,
    [open,notes,first,last,root,scale,center,adjust,drift])
  const selected=last-first+1
  const skipped=notes.slice(first,last+1).filter(n=>n.bypass).length
  return <details onToggle={e=>show(e.currentTarget.open)}>
    <summary>Correct selected notes</summary>
    {open && <>
      <p>{selected} selected · {skipped} bypassed · {NOTE_NAMES[root]} {SCALE_DISPLAY_NAMES[scale]}</p>
      <Slider name="Center correction" numeric min={0} max={100} unit="%" value={center} update={setCenter}/>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={adjust} onChange={e=>enable(e.currentTarget.checked)}/>
        Replace drift correction
      </label>
      {adjust && <Slider name="Selected drift" numeric min={0} max={100} unit="%" value={drift} update={setDrift}/>}
      <p>Move each detected center toward its scale target. This replaces earlier target shifts.
        Bypassed notes, bends and vibrato stay intact. Overall correction still applies.</p>
      <button disabled={next===notes} onClick={()=>apply(next,first)}>Apply to selected notes</button>
    </>}
  </details>
}

export function PitchPanel({ notes, frames, selected, strength, analyze, select, tune, changeStrength,
  root, scale, changeRoot, changeScale, snap, edit, through, extend }: PitchProps) {
  const active = notes?.[selected]
  if (!notes || !active) return <section className="fx-empty">
    <h3>Pitch editor</h3>
    <p>{notes ? 'No stable notes found. Try an isolated vocal or a sustained single note.' :
      'Use a single voice or instrument. Detected notes start at the nearest semitone.'}</p>
    <button onClick={analyze}>Analyze pitch</button>
  </section>
  const update = (change: Partial<Note>)=>edit(notes.map((n,i)=>i===selected ? {...n,...change} : n),selected)
  function reset(n:Note) {
    const next={...n,target:n.midi,drift:0,vibrato:100,bypass:false}
    delete next.bend
    return next
  }
  const phrase=notes.slice(selected,through+1)
  const transform=(f:(n:Note)=>Note,includeBypassed=false)=>edit(notes.map((n,i)=>
    i>=selected && i<=through && (includeBypassed || !n.bypass) ? f(n) : n),selected)
  const muted=phrase.every(n=>n.bypass)
  const cents = Math.round((active.midi - Math.round(active.midi)) * 100)
  const targetCents = Math.round((active.target - Math.round(active.target)) * 100)
  const shift = Math.round((active.target - active.midi) * 100)
  return <>
    <div className="fx-line">
      <button aria-label="Previous note" disabled={selected === 0} onClick={() => select(selected - 1)}><ChevronLeft /></button>
      <span>Note {selected + 1} of {notes.length} · {clock(active.start)}</span>
      <button aria-label="Next note" disabled={selected === notes.length - 1} onClick={() => select(selected + 1)}><ChevronRight /></button>
    </div>
    <PitchGraph through={through} notes={notes} frames={frames} selected={selected} select={select} tune={tune} edit={edit} strength={strength}/>
    <div className="fx-line">
      <span className="fx-source">{label(active.midi)} {cents >= 0 ? '+' : ''}{cents}¢</span>
      <button aria-label="Lower target" disabled={active.target - 1 < active.midi - 6} onClick={() => tune(active.target - 1)}><Minus /></button>
      <strong>→ {label(active.target)}{targetCents !== 0 && ' ' + (targetCents > 0 ? '+' : '') + targetCents + '¢'}</strong>
      <button aria-label="Raise target" disabled={active.target + 1 > active.midi + 6} onClick={() => tune(active.target + 1)}><Plus /></button>
    </div>
    <Slider name="Target offset" numeric="Enter cents" min={-600} max={600} unit="¢" value={shift}
      update={value => tune(relativeTarget(active.midi, value))}/>
    <div className="fx-line flex-wrap">
      <button onClick={() => edit(notes.map((n,i)=>i===selected ? reset(n) : n),selected)}>Use detected pitch</button>
      <button aria-pressed={!!active.bypass} onClick={()=>update({bypass:!active.bypass})}>Bypass note</button>
      <button onClick={() => snap(false)}>Snap note</button>
    </div>
    <details>
      <summary>Drift, vibrato and transitions</summary>
      <Slider name="Drift correction" min={0} max={100} unit="%" value={active.drift??0} update={drift=>update({drift,bypass:false})}/>
      <Slider name="Vibrato depth" min={0} max={200} unit="%" value={active.vibrato??100} update={vibrato=>update({vibrato,bypass:false})}/>
      <Slider name="Edge blend" min={0} max={100} unit=" ms" value={active.blend??10} update={blend=>update({blend})}/>
      <p>Drift correction reduces slow pitch changes. Vibrato depth scales faster motion around the detected center. Edge blend fades correction in and out of this segment.</p>
    </details>
    {active.curve && <Bend key={active.start} note={active} change={next=>edit(notes.map((n,i)=>i===selected ? next : n),selected)}/>}
    {notes.length>1 && <details>
      <summary>Phrase · {selected+1}–{through+1}</summary>
      <Slider name="Through note" numeric="Last note number" min={selected+1} max={notes.length} value={through+1} unit="" update={v=>extend(v-1)}/>
      <div className="fx-line flex-wrap">
        {[-1,1].map(step=><button key={step} disabled={muted || phrase.some(n=>!n.bypass && Math.abs(n.target+step-n.midi)>6+1e-10)}
          onClick={()=>transform(n=>({...n,target:n.target+step,bypass:false}))}>{step>0?'Raise':'Lower'} phrase</button>)}
        <button disabled={muted || phrase.length<2} onClick={()=>transform(n=>({...n,target:relativeTarget(n.midi,shift),bypass:false}))}>
          Use {shift>0?'+':''}{shift}¢ from each detected pitch
        </button>
        <button disabled={muted} onClick={()=>transform(n=>({...n,target:scaleTarget(n.midi,root,scale),bypass:false}))}>Snap phrase</button>
        <button aria-pressed={muted} onClick={()=>transform(n=>({...n,bypass:!muted}),true)}>Bypass phrase</button>
        <button disabled={muted} onClick={()=>transform(reset)}>Reset phrase</button>
      </div>
      <p>Phrase edits skip bypassed notes. Loop phrase repeats this range with 100 ms of context on each side. Select a new starting note to reset the range.</p>
    </details>}
    <div className="fx-scale">
      <label>Key
        <select value={root} aria-label="Pitch key" onChange={event => changeRoot(Number(event.target.value))}>
          {NOTE_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
        </select>
      </label>
      <label>Scale
        <select value={scale} aria-label="Pitch scale" onChange={event => changeScale(event.target.value)}>
          {Object.entries(SCALE_DISPLAY_NAMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
    <PhraseCorrection notes={notes} first={selected} last={through} root={root} scale={scale} apply={edit}/>
    <div className="fx-line flex-wrap">
      <button onClick={() => snap(true)}>Snap all notes</button>
      <button onClick={analyze}><RotateCcw size={15} /> Reset targets</button>
    </div>
    <Slider name="Correction" min={0} max={100} unit="%" value={strength} update={changeStrength} />
    <p>Tap a segment or drag it vertically to tune. Amber shows detection, blue shows the requested contour. Pitch runs before the rack. Correction affects all notes.</p>
  </>
}

interface AmpProps {
  name?: string; drive: number; trim: number
  load(file: File): void; changeDrive(value: number): void; changeTrim(value: number): void
}

export function AmpPanel({ name, drive, trim, load, changeDrive, changeTrim }: AmpProps) {
  return <>
    <section className="fx-empty">
      <h3>Neural Amp Modeler</h3>
      <p>Choose your own 48 kHz .nam file up to 1 MiB. Supported captures include standard A1 WaveNet 0.5.0 (16/8 channels) and mono LSTM 0.5.4 (one layer, hidden size 3). Only A1 allows an unspecified rate.</p>
      <label className="fx-load"><Upload size={16} /> {name ? 'Replace capture' : 'Choose .nam'}
        <input type="file" accept=".nam" aria-label="Choose NAM capture"
          onClick={e => { e.currentTarget.value = '' }} onChange={e => {
          const file = e.currentTarget.files?.[0]
          if (file) load(file)
        }} />
      </label>
      {name && <strong>{name}</strong>}
    </section>
    <Slider name="Input drive" min={-24} max={24} unit=" dB" value={drive} update={changeDrive} />
    <Slider name="Output trim" min={-36} max={12} unit=" dB" value={trim} update={changeTrim} />
    <p>Offline amp and cabinet processing. The capture stays on this device. Re-link the same file to edit this rack later.</p>
    <details><summary>Renderer licenses</summary><pre>{notices}</pre></details>
  </>
}

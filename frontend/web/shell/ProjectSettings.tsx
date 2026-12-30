import {ImportTempoPreference} from '../../src/components/ImportTempo'
import {NOTE_NAMES} from '../../src/utils/pianoRollPitch'
import {tapTempo} from '../metronome/tempo'
import { useRef,useState } from 'react'
import { Button } from '../../src/components/ui/Button'
import { TimeSignatureInput } from '../../src/components/ui/TimeSignatureInput'
import { tempoHelp, tempoRange, validTempo } from '../metronome/tempo'
import { defaults, setMeter } from '../metronome/preferences'
import { clock, end, RATE, type Session } from '../session'

export function ProjectSettings({doc, busy, save, close}:{
  doc:Session; busy:boolean; save(next:Session):Promise<void>; close():void
}) {
  const [name,rename]=useState(doc.name)
  const [notes,setNotes]=useState(doc.notes ?? '')
  const [explicit,mark]=useState(false)
  function setTempo(value:string) {mark(true);changeBpm(value)}
  const [tempo,changeBpm]=useState(String(doc.tempo ?? 120))
  const [meter,change]=useState(doc.metronome ?? defaults)
  const taps=useRef<number[]>([])
  const [bars,count]=useState(doc.countIn)
  const [key,setKey]=useState(doc.key)
  const [click,setClick]=useState(!!doc.click)
  const [error,report]=useState('')
  const beats=Number(tempo)
  const retimed=beats!==(doc.tempo ?? 120) || meter!==(doc.metronome ?? defaults)
  const dirty=bars!==doc.countIn||key!==doc.key||retimed || name.trim()!==doc.name || notes!==(doc.notes ?? '') || click!==!!doc.click
  const valid=validTempo(beats) && !!name.trim()
  async function submit() {
    if (!valid || !dirty || busy) return
    const next:Session={...doc,key,countIn:bars,name:name.trim(),tempo:beats,tempoIntent:explicit?'manual':doc.tempoIntent,click,metronome:meter,notes}
    if (!notes) delete next.notes
    report('')
    try { await save(next); close() }
    catch (e) { report(e instanceof Error ? e.message : 'Could not save project settings.') }
  }
  return <section data-saving={busy} className="space-y-4 text-sm">
    <label className="block">Project name
      <input className="mt-1 block min-h-11 w-full rounded border border-neutral-600 bg-neutral-950 px-3 select-text"
        value={name} maxLength={80} autoComplete="off" onChange={e=>rename(e.target.value)}/>
    </label>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2">Tempo
        <input type="number" {...tempoRange} inputMode="decimal" aria-invalid={!validTempo(beats)} value={tempo} onChange={e=>setTempo(e.target.value)}
          className="min-h-11 w-24 rounded border border-neutral-600 bg-neutral-950 pl-3 font-mono" aria-label="Project BPM"/> BPM
      </label>
      <div role="group" aria-label="Project time signature" className="flex items-center gap-3">Meter
        <TimeSignatureInput numerator={meter.numerator} denominator={meter.denominator}
          onChange={(n,d)=>change(m=>setMeter(m,n,d))} size="md"/>
      </div>
    </div>
    <div className="flex gap-1">
      <button className="action secondary" aria-label="Decrease tempo" disabled={!validTempo(beats-1)} onClick={()=>setTempo(String(+(beats-1).toFixed(1)))}>−</button>
      <button className="action secondary grow" onClick={()=>{
        const next=tapTempo(taps.current,performance.now())
        if(next) setTempo(String(next))
      }}>Tap tempo</button>
      <button className="action secondary" aria-label="Increase tempo" disabled={!validTempo(beats+1)} onClick={()=>setTempo(String(+(beats+1).toFixed(1)))}>+</button>
    </div>
    <label className="flex items-center justify-between">Project key
      <select aria-label="Project key" className="h-11 rounded bg-neutral-950 px-3" value={key?key.root+(key.scale==='minor'?12:0):''} onChange={e=>{
        const v=e.currentTarget.value
        setKey(v===''?undefined:{root:+v%12,scale:+v>=12?'minor':'major'})
      }}>
        <option value="">Unset</option>
        {['major','minor'].flatMap((s,i)=>NOTE_NAMES.map((n,j)=><option key={s+n} value={12*i+j}>{n} {s}</option>))}
      </select>
    </label>
    <p className="text-xs text-neutral-400">New pitch edits start in this key. Existing clips keep their pitches.</p>
    <label className="flex items-center justify-between">Recording count-in
      <select className="h-11 rounded bg-neutral-950 px-3" value={bars??0} onChange={e=>count(+e.target.value===2?2:+e.target.value===1?1:undefined)}>
        <option value="0">Off</option><option value="1">1 bar</option><option value="2">2 bars</option>
      </select>
    </label>
    <p className="text-xs text-neutral-400">The count plays before recording or punch lead-in. External clock followers use the incoming start.</p>
    <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={click}
      onChange={e=>setClick(e.target.checked)}/>Enable metronome</label>
    <ImportTempoPreference/>
    <p className="text-xs leading-5 text-neutral-400"><span className={validTempo(beats) ? '' : 'text-amber-300'}>{tempoHelp}</span> The grid and monitor click follow these settings until a tempo or meter change. Existing audio and instrument clips keep their timing.</p>
    {retimed && meter.print && <p className="text-amber-300">Regenerate the printed track in Metronome settings to hear the new timing on export.</p>}
    <label className="block">Project notes
      <textarea className="mt-1 block w-full rounded border border-neutral-600 bg-neutral-950 p-3 select-text"
        rows={4} value={notes} maxLength={4096} onChange={e=>setNotes(e.target.value)}/>
    </label>
    <p className="text-xs text-neutral-400">Notes travel with portable backups and shared project copies.</p>
    <footer className="flex flex-wrap items-center gap-2 border-t border-neutral-700 pt-3">
      <span className="mr-auto font-mono text-xs text-neutral-400">{RATE/1000} kHz · {doc.tracks.length} tracks · {clock(end(doc))}</span>
      <Button disabled={busy} onClick={close}>Cancel</Button>
      <button className="action primary" disabled={!valid || !dirty || busy} onClick={()=>void submit()}>Apply</button>
    </footer>
    {error && <p role="alert">{error}</p>}
  </section>
}

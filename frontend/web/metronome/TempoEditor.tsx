import { useRef, useState } from 'react'
import { MapPin, Pencil, Trash2 } from 'lucide-react'
import { Button } from '../../src/components/ui/Button'
import { clock, FRAME_LIMIT, RATE, uid, type Session } from '../session'
import { bars, type Grid } from '../shell/grid'
import { rangeSeconds } from '../stream/range'
import { tapTempo, tempoRange, validTempo } from './tempo'
import { markerLimits, TEMPO_LIMIT, tempoAt, validMarkerTempo, type TempoMarker } from './tempoMap'

interface Props {
  doc:Session
  frame:number
  grid:Grid
  busy:boolean
  close():void
  jump(frame:number):void
  save(doc:Session,description:string):Promise<void>
}

const field='min-h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2 font-mono text-sm'
export function TempoEditor({doc,grid,frame,busy,close,jump,save}:Props) {
  const points=doc.tempoMarkers ?? []
  const active=points.filter(m=>m.frame<=frame).at(-1)
  const atPlayhead=points.find(m=>m.frame===frame)
  const [id,select]=useState(atPlayhead?.id)
  const chosen=points.find(m=>m.id===id)
  const base=id===''
  const [bpm,type]=useState(String(active?.tempo ?? grid.tempo))
  const [position,locate]=useState(rangeSeconds(frame))
  const [error,report]=useState('')
  const [pending,wait]=useState(false)
  const taps=useRef<number[]>([])
  const form=useRef<HTMLFormElement>(null)
  const at=Math.round(Number(position)*RATE)
  const valid=position!=='' && Number(position)>=0 && Number.isSafeInteger(at) && at<FRAME_LIMIT
  const collision=points.find(m=>m.frame===at && m!==chosen)
  const tempo=Number(bpm)
  const invalid=(base?!validTempo(tempo):!validMarkerTempo(tempo)) ? (base?'Use 20–300':'Use 10–300')+' BPM in steps of 0.1.'
    :base?'':!valid?'Choose a time within the first 30 minutes.':collision?'There is already a change here. Edit it or choose another time.'
    :!chosen && points.length>=TEMPO_LIMIT?'This project has 256 tempo changes. Remove one to add another.':''
  const changed=base?(tempo!==grid.tempo||doc.tempoIntent==='unset'):at!==chosen?.frame || tempo!==chosen.tempo
  function edit(marker?:TempoMarker|'base') {
    taps.current=[]
    report('')
    select(marker==='base'?'':marker?.id)
    locate(rangeSeconds(marker && marker!=='base'?marker.frame:frame))
    type(String(marker==='base'?grid.tempo:marker?.tempo ?? active?.tempo ?? grid.tempo))
    form.current?.scrollIntoView({block:'nearest'})
  }
  async function commit(remove=false) {
    if (busy || pending || (!remove && (invalid || !changed))) return
    wait(true)
    report('')
    const changes=points.filter(m=>m!==chosen)
    if(!remove && !base) changes.push({id:chosen?.id ?? uid(),frame:at,tempo})
    const next:Session=base ? {...doc,tempo,tempoIntent:'manual'} : {...doc,tempoIntent:'manual',tempoMarkers:changes.sort((a,b)=>a.frame-b.frame)}
    if(!base && !changes.length) delete next.tempoMarkers
    try {
      await save(next,base?'project tempo':remove?'remove tempo marker':chosen?'edit tempo marker':'add tempo marker')
      if(!remove && !base) jump(at)
      close()
    } catch(e) {report((e as Error).message);wait(false)}
  }
  return <section data-saving={busy || pending} className="min-w-0 space-y-3 text-sm">
    <form ref={form} onSubmit={e=>{e.preventDefault();void commit()}} noValidate>
      <fieldset disabled={busy || pending} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong>{base?'Starting tempo':chosen?'Edit tempo change':'New tempo change'}</strong>
          <Button size="xs" onClick={()=>edit()} type="button">New change</Button>
        </div>
        {!base && <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-28 flex-1">Time in seconds
            <input type="number" step="any" min="0" inputMode="decimal" className={field}
              aria-label="Tempo change time in seconds" value={position} onChange={e=>locate(e.target.value)}/>
          </label>
          <button type="button" className="action secondary" onClick={()=>locate(rangeSeconds(frame))}>At playhead</button>
        </div>}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">Tempo · BPM
            <input type="number" {...(base?tempoRange:markerLimits)} inputMode="decimal" className={field}
              aria-label="Tempo map BPM" value={bpm} onChange={e=>type(e.target.value)}/>
          </label>
          <button className="action secondary" type="button" onClick={()=>{
            const next=tapTempo(taps.current,performance.now())
            if(next) type(String(next))
          }}>Tap BPM</button>
        </div>
        {!base && valid && <p className="font-mono text-xs text-sky-300">
          {bars(at,grid)} · {clock(at)} · {grid.map?tempoAt(grid.map,at):grid.tempo} BPM now
        </p>}
        {invalid && <p className="text-xs text-amber-300">{invalid}</p>}
        {error && <p role="alert" className="text-amber-300">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {chosen && <button type="button" className="action secondary" onClick={()=>void commit(true)}>
            <Trash2 size={14}/>Remove</button>}
          <button type="submit" className="action primary ml-auto" disabled={!changed || !!invalid}>
            {base?'Save starting tempo':chosen?'Save change':'Add tempo change'}</button>
        </div>
      </fieldset>
    </form>
    <p className="text-xs leading-5 text-neutral-400">Tempo changes affect the grid, bars and metronome. Audio and rendered instruments keep their positions and lengths.
      {doc.metronome?.print && ' Render the click track again to update its timing.'}</p>
    <div className="divide-y divide-neutral-700 border-y border-neutral-700">
      <button className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-xs hover:bg-neutral-800"
        disabled={busy || pending} onClick={()=>edit('base')} aria-label="Edit starting tempo">
        Starting tempo <span className="ml-auto font-mono">{grid.tempo} BPM</span><Pencil size={14}/>
      </button>
      {points.map(m=><div key={m.id} className="flex items-center gap-2 text-xs">
        <button className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 text-left hover:bg-neutral-800 aria-current:text-sky-300"
          aria-current={m===active} disabled={busy || pending} onClick={()=>{jump(m.frame);close()}}
          aria-label={'Go to '+rangeSeconds(m.frame)+' seconds'}>
          <MapPin size={14}/><span className="font-mono">{clock(m.frame)}</span>
          <span className="ml-auto font-mono">{m.tempo} BPM</span></button>
        <button className="flex min-h-11 min-w-11 items-center justify-center rounded hover:bg-neutral-700"
          disabled={busy || pending} aria-label={'Edit tempo at '+rangeSeconds(m.frame)+' seconds'} onClick={()=>edit(m)}>
          <Pencil size={15}/></button>
      </div>)}
    </div>
  </section>
}

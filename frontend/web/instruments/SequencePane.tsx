import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { TRACK_LIMIT, clock } from '../session'
import { renderSequence } from './renderSequence'
import { arrangeSong, repeatPattern, type ArrangementContext, type Sequence } from './arrange'
import { atStep, voices, type Voice, type Pattern } from './pattern'
import type { MidiSong } from './midi'

interface Props {
  song?: MidiSong
  initialQuantize?:boolean
  pattern: Pattern
  context: ArrangementContext
  close(): void
  back(): void
  lock(busy:boolean): void
  complete(): void
}

function message(e: unknown) { return e instanceof Error ? e.message : 'Cannot add the sequence.' }

export function SequencePane({ song, initialQuantize=true, pattern, context, lock, close, back, complete }:Props) {
  const slots = TRACK_LIMIT - context.state.doc.tracks.length
  const [parts, pick] = useState(() => song?.parts.map((p,i) => ({index:i, voice:p.voice, chosen:i<slots})) ?? [])
  const [splitDrums,split] = useState(false)
  const [snapDrums,setSnapDrums] = useState(initialQuantize)
  const [count, repeat] = useState(4)
  const [confirmed, approve] = useState(false)
  const [error, report] = useState('')
  const [progress, status] = useState('')
  const [saving, publish] = useState(false)
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => { job.current?.abort() }, [])
  const { plan, issue } = useMemo(() => {
    try {
      const plan = song ? arrangeSong(context, song, parts.filter(p=>p.chosen)
        .map(part=>part.voice==='drums'?{...part,quantize:snapDrums}:part),true) : repeatPattern(context,pattern,count,splitDrums)
      return { plan }
    } catch (e) { return { issue:message(e) } }
  },[context,pattern,song,parts,count,splitDrums,snapDrums])
  const discard = song && pattern.notes.length > 0
  const selected = parts.filter(p=>p.chosen).length
  async function add(sequence: Sequence) {
    if (job.current) return
    const controller = job.current = new AbortController()
    const signal = controller.signal
    report('')
    lock(true)
    status('Rendering instruments…')
    try {
      const { snapshot, selected } = await renderSequence(context,sequence,signal,
        (done,total) => status('Rendering · ' + done + ' of ' + total))
      signal.throwIfAborted()
      publish(true)
      status('Saving tracks…')
      await context.commit(snapshot,selected)
      if (!signal.aborted) complete()
    } catch (e) { if (!signal.aborted) report(message(e)) }
    finally {
      job.current = null
      lock(false)
      status('')
      publish(false)
    }
  }
  return <>
    <fieldset disabled={!!progress}>
      <div className="os-title">
        <h2>{song ? 'Import song' : 'Repeat on timeline'}</h2>
        <button aria-label="Close MIDI" onClick={close}><X size={18}/></button>
      </div>
      {song ? <>
        <p>{selected} selected · {slots} free tracks. Each part becomes a track of editable clips.</p>
        <div className="os-seq-actions">
          <button className="choice" onClick={() => pick(parts.map(p=>({...p,chosen:p.index<slots})))}>
            {parts.length > slots ? 'Select first ' + slots : 'Select all'}
          </button>
          <button className="choice" onClick={() => pick(parts.map(p=>({...p,chosen:false})))}>Clear</button>
        </div>
        <div className="os-seq-parts" role="group" aria-label="Song parts">
          {parts.map(choice => {
            const p = song.parts[choice.index]
            const label = 'Track '+p.track+' · '+(p.zone?'MPE '+p.zone:'Ch '+p.channel)+(p.port?' · Port '+p.port:'')+(p.layer?' · Layer '+p.layer:'')
            function change(next: Partial<typeof choice>) {
              pick(parts.map(part=>part===choice ? {...part,...next} : part))
              report('')
            }
            return <div key={choice.index}>
              <label>
                <input type="checkbox" checked={choice.chosen} aria-label={label}
                  disabled={!choice.chosen && selected >= slots} onChange={e => change({ chosen:e.target.checked })}/>
                <span>{label}<small>{p.name ? p.name+' · ' : ''}{p.notes.length} {p.notes.length === 1 ? 'note' : 'notes'}</small></span>
              </label>
              <select aria-label={'Sound for '+label} value={choice.voice} disabled={!choice.chosen}
                onChange={e => change({ voice:e.target.value as Voice })}>
                {Object.entries(voices).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>
          })}
        </div>
        {parts.some(p=>p.chosen && p.voice==='drums') && <>
          <label className="os-seq-confirm">
            <input type="checkbox" checked={snapDrums} onChange={e=>{setSnapDrums(e.currentTarget.checked); report('')}}/>
            Snap drum hits to 1/16
          </label>
          <p>{snapDrums ? 'Snap the first hit of each roll. Keep the spacing between strikes.'
            : 'Keep drum timing to the nearest MIDI tick at 480 PPQ.'}</p>
        </>}
      </> : <label>Repetitions
        <input aria-label="Repetitions" type="number" min={1} max={512} inputMode="numeric" value={count || ''}
          onChange={e => { repeat(e.target.valueAsNumber); report('') }}/>
      </label>}
      {!song && pattern.voice==='drums' && <>
        <label className="os-seq-confirm">
          <input type="checkbox" checked={splitDrums} onChange={e=>{split(e.target.checked);report('')}}/>
          Separate drum tracks
        </label>
        {splitDrums && <p>Open and closed hats stay together. Muted pieces share a track with their open hits.
          Set levels and effects for each track in Mixer.
          Check the mix level after splitting, as each track has its own peak limit.</p>}
      </>}
      {plan && <div className="os-midi-summary" role="status">
        {splitDrums && <p>{plan.lanes.length} tracks · {plan.lanes.map(part=>part.name).join(', ')}</p>}
        <strong>{plan.bars} {plan.bars === 1 ? 'bar' : 'bars'} · {plan.tempo} BPM{plan.tempoRounded && ' (rounded)'} · {plan.clips} {plan.clips === 1 ? 'clip' : 'clips'}</strong>
        <p>{clock(context.frame)} – {clock(context.frame+(plan.clock?.frames ?? atStep(plan.tempo,plan.bars*16)))} · {(plan.bytes / 1048576).toFixed(1)} MiB</p>
        {plan.trailingRest && <p>One editable rest keeps the final silent bars.</p>}
        {plan.clock && <>
          <p>File meter · {plan.clock.meter.numerator}/{plan.clock.meter.denominator} · {plan.clock.markers.length} tempo {plan.clock.markers.length===1 ? 'change' : 'changes'}</p>
          {!!plan.clock.meters?.length && <p>Time signature changes · {plan.clock.meters.length}</p>}
          <p>{plan.clock.adopt ? 'The empty project will adopt the file tempo and meter. Changes are placed relative to the playhead.'
            : 'The project tempo, meter and changes stay unchanged. Imported clips keep the file timing relative to the playhead.'}</p>
        </>}
        {!plan.clock && context.state.doc.tempo !== undefined && plan.tempo !== context.state.doc.tempo &&
          <p>The project will stay at {context.state.doc.tempo} BPM. These clips keep their own tempo.</p>}
        {!!plan.adjusted && <p>Timing or length adjusted for {plan.adjusted} {plan.adjusted===1?'note':'notes'}.</p>}
        {!!plan.divided && <p>{plan.divided} extra attacks where holds cross clip boundaries.</p>}
      </div>}
      <p>{song ? 'Each time signature starts a bar. Tempo changes split editable clips. Silent passages may become gaps. Set sustain and controllers before choosing a song. ' : ''}
        Undo removes the entire addition. Edit individual clips afterwards.</p>
      {discard && <label className="os-seq-confirm">
        <input type="checkbox" checked={confirmed} onChange={e => approve(e.target.checked)}/>
        Discard my unsaved grid and import the file instead
      </label>}
      {(issue || error) && <p role="alert">{issue || error}</p>}
      <div className="os-seq-actions">
        <button className="choice" onClick={back}>Back</button>
        <button className="primary" disabled={!plan || !!discard && !confirmed} onClick={() => plan && void add(plan)}>
          {song ? 'Add song' : 'Add sequence'}
        </button>
      </div>
    </fieldset>
    {progress && <div className="os-seq-progress" role="status">
      <span>{progress}</span>{!saving && <button onClick={() => job.current?.abort()}>Cancel</button>}
    </div>}
  </>
}

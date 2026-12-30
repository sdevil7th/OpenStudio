import { useEffect, useMemo, useRef, useState } from 'react'
import { FileDown, Piano, Play, Square } from 'lucide-react'
import { region } from '../editing'
import { clock, PROJECT_LIMIT, type Clip } from '../session'
import type { Snapshot } from '../library'
import { arrangeSong, type ArrangementContext } from '../instruments/arrange'
import { renderSequence } from '../instruments/renderSequence'
import { Player } from '../instruments/player'
import { detectedMidi } from '../instruments/sessionMidi'
import { writeMidi } from '../instruments/midi'
import { pitchName, voices, type Pattern, type Voice } from '../instruments/pattern'
import { transcribe, transcribeSong } from './index'
import { shortLimit, type Transcription } from './analysis'
import { detectionClock, type SongNotes } from './song'

interface Props {
  inactive:boolean
  current:Snapshot
  clip:Clip
  budget?:number
  notes(pattern:Pattern):void
  insert(next:Snapshot, selected:string):Promise<void>
  working(active:boolean):void
  save(file:Blob,name:string):void|Promise<void>
}

function reason(e:unknown) { return e instanceof Error ? e.message : 'Pitch analysis failed.' }

export function NoteDetection({inactive,current,clip,budget=PROJECT_LIMIT,notes,insert,working,save}:Props) {
  const {tempo,meter,passage}=detectionClock(current.doc,clip)
  const changes=passage?.markers.length ?? 0
  const short = !passage && clip.length <= shortLimit(tempo)
  const [result, review] = useState<Transcription | SongNotes>()
  const [voice, sound] = useState<Voice>('keys')
  const [page, choose] = useState(0)
  const [player] = useState(() => new Player())
  const [playing, play] = useState(false)
  const [message, report] = useState('')
  const [status, progress] = useState('')
  const [saving, seal] = useState(false)
  const job = useRef<AbortController | null>(null)
  const song = result && 'song' in result ? result.song : undefined
  const context: ArrangementContext = { state:current, frame:clip.start, budget, commit:insert }
  const {plan,issue} = useMemo(() => {
    if (!song) return {}
    try { return {plan:arrangeSong(context,song,[{index:0,voice}])} }
    catch (e) { return {issue:reason(e)} }
  },[current,clip.start,budget,song,voice])
  const sections = plan?.lanes[0].segments.filter(s=>s.pattern.notes.length)
  const section = sections?.[page]
  function stop() { player.stop(); play(false) }
  // A stem job hides these controls. Retire even a still-rendering loop
  // before its Stop button becomes inaccessible.
  useEffect(()=>{
    if(inactive){player.dispose();play(false)}
  },[inactive,player])
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange',hidden)
    return () => {
      document.removeEventListener('visibilitychange',hidden)
      job.current?.abort()
      player.dispose()
    }
  },[player])
  async function run(task:(signal:AbortSignal)=>Promise<void>) {
    if (job.current) return
    stop()
    const owner = job.current = new AbortController()
    working(true)
    report('')
    try { await task(owner.signal) }
    catch (e) {
      report(owner.signal.aborted ? 'Cancelled. No track was added.' : reason(e))
    } finally {
      job.current = null
      progress('')
      seal(false)
      working(false)
    }
  }
  async function detect(signal:AbortSignal) {
    progress('Preparing pitch analysis…')
    const source = current.media.get(clip.asset)
    if (!source) throw Error('Source audio is unavailable.')
    const work = { signal, progress:(p:number) => progress('Analyzing · '+Math.round(100*p)+'%') }
    const value = short ? await transcribe(await region(current,clip),tempo,work)
      : await transcribeSong(source,clip,tempo,{...work,passage})
    signal.throwIfAborted()
    review(value)
  }
  async function add(signal:AbortSignal) {
    if (!plan) return
    progress('Rendering notes…')
    const {snapshot,selected} = await renderSequence(context,plan,signal,
      (done,total)=>progress('Rendering · '+done+' of '+total))
    signal.throwIfAborted()
    seal(true)
    progress('Saving notes…')
    await insert(snapshot,selected)
  }
  async function exportNotes() {
    if (!result) return
    seal(true)
    progress('Preparing MIDI…')
    const file = 'pattern' in result ? writeMidi(result.pattern) : detectedMidi(result.song,voice)
    await save(file,'OpenStudio-Notes.mid')
  }
  function preview(section:{pattern:Pattern;offset:number;length:number}) {
    if (playing) return stop()
    report('')
    play(true)
    void player.loop(section.pattern,step=>{if(step<0) play(false)},section).catch(e => {
      if (e instanceof DOMException && e.name === 'AbortError') return
      play(false)
      report(reason(e))
    })
  }
  return <div className="text-sm leading-relaxed">
    <h3 className="mt-3 font-semibold">Audio to notes · on this device</h3>
    <p className="text-zinc-400">Spotify Basic Pitch · {tempo} BPM · {meter.numerator}/{meter.denominator} · sixteenths. {short
      ? 'Review the notes before adding a track.'
      : 'Scan the selected clip in sections. Keep Studio open. The original audio stays intact.'}</p>
    {passage && <p className="text-xs text-sky-300">
      The grid starts at the clip edge{changes ? ' and follows '+changes+(changes===1?' tempo change':' tempo changes') : ''}.
      {' '}MIDI keeps the meter and any held notes across changes.
    </p>}
    {status ? <div className="mt-2 flex items-center justify-between gap-2">
      <span role="status" className="text-sky-300">{status}</span>
      {!saving && <button className="min-h-11 px-3" onClick={() => job.current?.abort()}>Cancel</button>}
    </div> : !result ?
      <button className="choice" onClick={() => void run(detect)}><Piano size={17}/> Detect notes locally</button>
      : 'pattern' in result ? <>
        <p className="mt-2">{result.pattern.notes.length} {result.pattern.notes.length === 1 ? 'note' : 'notes'} · {result.skipped} skipped</p>
        <button className="choice" onClick={() => notes(result.pattern)}><Piano size={17}/> Review notes</button>
      </> : <>
        <p className="mt-2">{result.song.parts[0].notes.length} detected · {result.skipped} skipped · {result.song.bars} {result.song.bars===1?'bar':'bars'}</p>
        {issue && <p role="alert" className="text-amber-200">{issue} Split the source or save just the MIDI notes.</p>}
        <label className="mt-2 flex items-center justify-between gap-2">Instrument
            <select aria-label="Instrument" className="h-11 rounded bg-zinc-900 px-3" value={voice}
              onChange={e=>{stop();sound(e.target.value as Voice)}}>
              {Object.entries(voices).filter(([id])=>id!=='drums').map(([id,name])=>
                <option key={id} value={id}>{name}</option>)}
            </select>
        </label>
        {plan && sections && section && <>
          <label className="mt-2 flex items-center justify-between gap-2">Review
            <select aria-label="Review" className="h-11 max-w-2/3 rounded bg-zinc-900 px-3" value={page}
              onChange={e=>{stop();choose(Number(e.target.value))}}>
              {sections.map(({start,pattern},index)=><option key={start} value={index}>
                {clock(clip.start+start)} · {pattern.notes.length} {pattern.notes.length === 1 ? 'note' : 'notes'}
              </option>)}
            </select>
          </label>
          <button className="choice" onClick={()=>preview(section)}>
            {playing ? <Square size={16}/> : <Play size={16}/>}
            {playing ? 'Stop preview' : 'Loop selected section'}
          </button>
          <details className="mt-2">
            <summary className="cursor-pointer py-2">Notes in this section</summary>
            <div className="max-h-36 overflow-y-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead><tr><th>Pitch</th><th>Step</th><th>Length</th><th>Velocity</th></tr></thead>
                <tbody>{section.pattern.notes.map(n=><tr key={n.pitch+'-'+n.step}>
                  <td>{pitchName(n.pitch,false)}</td><td>{n.step+1}</td><td>{n.length}</td><td>{n.velocity}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </details>
          <p className="mt-2 text-zinc-400">{plan.clips} editable {plan.clips === 1 ? 'clip' : 'clips'} · {(plan.bytes/1048576).toFixed(1)} MiB.
            {!!plan.divided && ' Long holds and clip boundaries add '+plan.divided+(plan.divided === 1 ? ' attack.' : ' attacks.')}
            {' '}Edit individual clips after adding the track. Undo removes the whole addition.</p>
          <button className="choice" onClick={()=>void run(add)}><Piano size={17}/> Add all notes as a track</button>
        </>}
      </>}
    {!status && result && <>
      <button className="choice" onClick={()=>void run(exportNotes)}><FileDown size={17}/> Save detected notes · MIDI</button>
      {song && <p className="mt-1 text-xs text-zinc-400">MIDI starts at the selection and keeps long holds. No track or audio is added.</p>}
    </>}
    {message && <p className="my-2 text-amber-200" role="status">{message}</p>}
  </div>
}

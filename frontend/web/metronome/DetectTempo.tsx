import { useEffect, useRef, useState } from 'react'
import {beginPulse,answerPulseRead} from './pulseTask'
import { Pause, Play, ScanLine } from 'lucide-react'
import { TempoAuditionPlayer } from '../../src/utils/tempoAudition'
import { RATE, uid, readFrames, clock, type Session, type Clip, type Source } from '../session'
import { wav } from '../wav'
import { tempoHelp, validTempo } from './tempo'
import { TEMPO_LIMIT } from './tempoMap'
import { pulseGrouping, pulsePhase, type PulseResult } from './pulse'

interface Props {
  onImport?:boolean
  clip:Clip
  source:Source
  doc:Session
  range?:{from:number;to:number;mode?:'edit'|'loop'|'punch'}
  save(doc:Session):Promise<void>
}

function base64(audio:ArrayBuffer) {
  const bytes=new Uint8Array(audio)
  let parts=''
  for(let i=0;i<bytes.length;i+=16384) parts+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(parts)
}

export function DetectTempo({clip,source,range,doc,save,onImport}:Props) {
  const [overlap,limit]=useState(false)
  const [result,review]=useState<PulseResult>()
  const [pending,wait]=useState(false)
  const [progress,update]=useState(0)
  const [message,report]=useState('')
  const [position,seek]=useState(0)
  const [tempo,type]=useState('')
  const [playing,listen]=useState(false)
  const [saving,commit]=useState(false)
  const job=useRef<Worker|undefined>(undefined)
  const player=useRef<TempoAuditionPlayer|undefined>(undefined)
  const clipEnd=clip.start+clip.length
  const from=Math.max(clip.start,range?.from??0), to=Math.min(clipEnd,range?.to??clipEnd)
  const start=overlap?from:clip.start, length=overlap?to-from:clip.length
  const offset=clip.offset+start-clip.start
  const marker=doc.tempoMarkers?.find(m=>m.frame===start)
  const addPoint=start>0 || !!marker
  const canAdd=!!marker || (doc.tempoMarkers?.length??0)<TEMPO_LIMIT
  const bpm=Number(tempo), section=result?.sections[position]
  function dispose() {
    job.current?.terminate()
    job.current=undefined
    player.current?.dispose()
    player.current=undefined
  }
  useEffect(()=>{if(onImport) analyze(); return dispose},[])
  function stop() {
    dispose()
    wait(false)
    listen(false)
    report('')
  }
  function analyze() {
    stop()
    update(0)
    review(undefined)
    seek(0)
    wait(true)
    try {
      const task=job.current=new Worker(new URL('./pulse.worker.ts',import.meta.url),{type:'module'})
      task.onmessage=({data})=>{
        if(task!==job.current) return
        if(answerPulseRead(task,source,data)) return
        if('progress' in data) {update(data.progress);return}
        stop()
        if(data.error) report(data.error)
        else {review(data.result);type(String(data.result.bpm))}
      }
      task.onerror=task.onmessageerror=()=>{
        if(job.current===task) {stop();report('Tempo analysis failed. Try a shorter range.')}
      }
      beginPulse(task,source,offset,length)
    } catch {stop();report('Cannot start local tempo analysis.')}
  }
  async function preview() {
    if(!section || !validTempo(bpm)) return
    stop()
    const owner=player.current=new TempoAuditionPlayer()
    listen(true)
    try {
      await owner.ready()
      if(owner!==player.current) return
      const frames=Math.min(section.length,8*RATE)
      const audio=await readFrames(source,offset+section.start,frames)
      if(owner!==player.current) return
      await owner.play({bpm,rangeStartSeconds:0,durationSeconds:frames/RATE,
        wavBase64:base64(wav(audio)),phaseSeconds:pulsePhase(section,bpm),
        pulseGrouping:pulseGrouping(doc.metronome),onEnded:()=>{if(player.current===owner) stop()}})
    } catch {
      if(player.current===owner) {stop();report('Cannot preview. Check your audio output.')}
    }
  }
  async function apply(point:boolean) {
    if(!validTempo(bpm) || saving || (point&&!canAdd)) return
    stop()
    commit(true)
    try {
      const changes=(doc.tempoMarkers??[]).filter(m=>m.frame!==start)
      changes.push({id:marker?.id??uid(),frame:start,tempo:bpm})
      await save(point?{...doc,tempoMarkers:changes.sort((a,b)=>a.frame-b.frame)}:{...doc,tempo:bpm,tempoIntent:'detected'})
    } catch(e) {report(e instanceof Error?e.message:'Tempo could not be saved.')}
    finally {commit(false)}
  }
  return <fieldset data-saving={saving} disabled={saving} className="min-w-0 space-y-3 text-sm">
    <p className="truncate text-sky-300">{clip.name} · {clock(length)}</p>
    <p>Compare up to three sections on this device. The click follows a possible quarter-note pulse in the source audio.</p>
    {range && <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={overlap} disabled={pending || to-from<3*RATE} onChange={e=>{
        stop();review(undefined);limit(e.currentTarget.checked)
      }}/> {range?.mode==='edit'?'Only the edit selection overlap':'Only the loop or punch overlap'}
    </label>}
    {length<3*RATE && <p>Choose a clip at least 3 seconds long.</p>}
    {pending ? <div className="flex items-center justify-between">
      <span role="status">Analyzing · {Math.round(progress*100)}%</span>
      <button className="action secondary" onClick={stop}>Cancel analysis</button>
    </div> : <button disabled={length<3*RATE} className="action secondary" onClick={analyze}><ScanLine size={17}/> Analyze tempo</button>}
    {message && <p role="alert" className="text-amber-200">{message}</p>}
    {result && section && <>
      <p className="text-xs text-zinc-300">{result.strength<.5?'Weak':result.strength<.8?'Moderate':'Strong'} pulse evidence · {Math.round(result.strength*100)}% · {result.sections.length} {result.sections.length===1?'section':'sections'}</p>
      {result.varied && <p className="text-amber-200">Sections suggest different tempos. Check each by ear.</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Tempo candidates">
        {result.choices.map(n=><button key={n} className={'action '+(bpm===n?'primary':'secondary')} aria-pressed={bpm===n}
          onClick={()=>{stop();type(String(n))}}>{n} BPM</button>)}
      </div>
      <label className="flex items-center justify-between gap-2">Tempo · BPM
        <input className="min-h-11 w-28 rounded border border-neutral-700 bg-neutral-950 p-2" aria-label="Detected tempo in BPM"
          type="number" min="20" max="300" step=".1" inputMode="decimal"
          value={tempo} onChange={e=>{stop();type(e.currentTarget.value)}}/>
      </label>
      {!validTempo(bpm) && <p role="alert">{tempoHelp}</p>}
      {result.sections.length>1 && <select className="min-h-11 w-full rounded bg-neutral-950 p-2" aria-label="Tempo preview section"
        value={position} onChange={e=>{stop();seek(Number(e.currentTarget.value))}}>
        {result.sections.map((s,i)=><option key={s.start} value={i}>{clock(s.start+start)} · {s.bpm} BPM</option>)}
      </select>}
      <button className="action secondary" disabled={!validTempo(bpm)} onClick={playing?stop:preview}>
        {playing?<><Pause size={16}/> Stop preview</>:<><Play size={16}/> Preview with click</>}
      </button>
      <p className="text-xs text-zinc-400">Preview uses an estimated beat offset. Applying changes tempo only. Clips stay in place and the existing grid phase continues.</p>
      {addPoint && <button className="action primary" disabled={!canAdd || !validTempo(bpm) || marker?.tempo===bpm}
        onClick={()=>void apply(true)}>{marker?'Update':'Add'} tempo at {clock(start)}</button>}
      {!canAdd && <p>The map already has 256 changes.</p>}
      {doc.tempoMarkers?.[0]?.frame!==0 && <div>
        <button className={'action'+(addPoint?' secondary':' primary')} disabled={!validTempo(bpm) || ((doc.tempo??120)===bpm && doc.tempoIntent!=='unset')}
          onClick={()=>void apply(false)}>Set starting tempo</button>
        {!!doc.tempoMarkers?.length && <p className="mt-2 text-xs text-zinc-400">Starting tempo applies until the first existing tempo change.</p>}
      </div>}
    </>}
  </fieldset>
}

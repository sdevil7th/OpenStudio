import type {Snapshot} from '../library'
import {beginPulse,answerPulseRead} from './pulseTask'
import {type Session, type Media, RATE} from '../session'
import {tempoPolicy, type PulseEvidence} from '../../src/utils/importTempo'
import type {PulseResult} from './pulse'

export function firstImportEligible(doc:Session) {
  return doc.tempoIntent==='unset' && (doc.tempo??120)===120 && tempoPolicy()!=='off' &&
    !doc.desktop && !doc.tempoMarkers?.length && !doc.meterMarkers?.length && !doc.chords &&
    doc.tracks.every(t=>!t.clips.length&&!t.automation?.length&&!t.panLine?.length&&!t.sendLines?.length)
}

// Only reuse completed evidence for the same immutable clips, source objects
// and grid. Fader commits create a fresh media map with the same values.
export function sameImportPulseInputs(before:Snapshot,after:Snapshot) {
  const a=before.doc,b=after.doc
  if(a.id!==b.id || a.desktop || b.desktop || a.tempoIntent!=='unset' || b.tempoIntent!=='unset' ||
      a.tempo!==b.tempo || a.meterMarkers!==b.meterMarkers || a.tempoMarkers!==b.tempoMarkers ||
      a.metronome!==b.metronome || a.chords!==b.chords || a.tracks.length!==b.tracks.length)return false
  return a.tracks.every((track,i)=>{
    const next=b.tracks[i]
    return track.id===next.id && track.clips===next.clips &&
      track.clips.every(({asset})=>before.media.has(asset) && before.media.get(asset)===after.media.get(asset))
  })
}

// One worker per batch. Never clone the entire media collection for an analysis.
export function importPulse(doc:Session,media:Media,progress:(done:number,total:number)=>void,
    finish:(evidence:PulseEvidence[],partial:boolean,completed:number,total:number)=>void) {
  const clips=doc.tracks.flatMap(t=>t.clips).filter(c=>c.length>=3*RATE)
  const evidence:PulseEvidence[]=[]
  let n=0,stopped=false,partial=false
  let worker:Worker|undefined
  const cancel=()=>{stopped=true;worker?.terminate()}
  const end=(partial:boolean)=>{if(stopped)return;cancel();finish(evidence,partial,n,clips.length)}
  function next(){
    if(stopped) return
    if(n===clips.length) return end(partial)
    progress(n,clips.length)
    const clip=clips[n]
    try { beginPulse(worker!,media.get(clip.asset)!,clip.offset,clip.length) }
    catch {end(true)}
  }
  // Short takes still offer Tap, but have no analysis work to schedule.
  if(!clips.length){end(false);return cancel}
  try {
    worker=new Worker(new URL('./pulse.worker.ts',import.meta.url),{type:'module'})
    worker.onerror=worker.onmessageerror=()=>end(true)
    worker.onmessage=({data})=>{
      if(stopped||'progress' in data||answerPulseRead(worker!,media.get(clips[n].asset)!,data)) return
      if(data.error&&!data.abstained) partial=true
      const result:PulseResult|undefined=data.result
      const {id,name}=clips[n++]
      if(result) evidence.push({id,name,bpm:result.bpm,strength:result.strength,
        varied:result.varied,sections:result.sections.map(s=>s.bpm),rival:result.rival})
      next()
    }
    next()
  } catch { end(true) }
  return cancel
}

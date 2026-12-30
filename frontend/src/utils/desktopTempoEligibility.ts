import type {DAWState, Track} from '../store/useDAWStore'
import {clipSourceDescriptor} from './clipSourceDescriptor'

// A deliberate clock or timed material takes precedence over assistance,
// even if it appeared while a native source read was in flight.
export function hasTiming(s:DAWState) {
  return s.transport.tempoIntent!=='unset'||s.transport.tempo!==120||!!s.tempoMarkers.length||
    !!s.metronomeTrackId||!!s.chordTrack?.regions?.length||s.masterAutomationLanes?.some(l=>l.points.length)||
    s.stepSequencer?.steps.some(row=>row.some(Boolean)) || !!s.drumPatterns?.length
}

export function importSourceKey(tracks:Track[],batch:string[]):string|undefined {
  const ids=new Set(batch)
  const sources=[]
  for(const t of tracks){
    if(t.midiClips.length||t.automationLanes.some(l=>l.points.length)) return
    for(const c of t.clips){
      if(!ids.delete(c.id) && c.importStatus!=='failed')return
      if(c.importStatus==='failed') {sources.push([c.id,'failed']);continue}
      if(c.importStatus!=='ready') return ''
      sources.push([t.id,c.id,c.sampleRate,clipSourceDescriptor(c)])
    }
  }
  if(ids.size) return
  return JSON.stringify(sources)
}

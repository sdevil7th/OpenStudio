import { FRAME_LIMIT, RATE, type Session } from '../session'
import { validTempo } from '../metronome/tempo'
import { checkTempoMarkers, tempoMap, validMarkerTempo, type TempoMarker } from '../metronome/tempoMap'

export const ppq=960
export interface TempoEvent { tick:number; micros:number }

// One frame at 48 kHz is exactly 20,000 microseconds × PPQ. Accumulate
// elapsed time using the integer tempo bytes the receiving player will
// actually see. Rounding individual marker distances would compound errors.
const unitsPerFrame=1000000*ppq/RATE
interface Change extends TempoEvent { elapsed:number }

export function conductorClock(doc:Session) {
  // Keep the implicit project clock when the first instrument was imported
  // into a populated session at a different rate.
  const tempo=doc.tempo ?? 120
  if (!validTempo(tempo)) throw Error('Invalid MIDI tempo.')
  return conductorAt(tempo,doc.tempoMarkers ?? [])
}

// A clip can begin inside a slower tempo marker than the project BPM permits.
export function conductorAt(tempo:number,markers:TempoMarker[]) {
  checkTempoMarkers(markers,FRAME_LIMIT)
  if (!validMarkerTempo(tempo)) throw Error('Invalid selection tempo.')
  const changes:Change[]=[]
  for (const {frame,rate} of tempoMap(tempo,markers)) {
    const micros=Math.round(600000000/rate)
    const previous=changes[changes.length-1]
    if (!previous) {
      changes.push({tick:0,elapsed:0,micros})
      continue
    }
    const delta=Math.round((frame*unitsPerFrame-previous.elapsed)/previous.micros)
    if (delta<=0) throw Error('Two tempo changes share a MIDI tick. Move them farther apart before exporting.')
    changes.push({tick:previous.tick+delta, elapsed:previous.elapsed+delta*previous.micros, micros})
  }

  function tick(frame:number) {
    // Preserve the original constant-tempo file coordinates.
    if (!markers.length) return Math.round(frame*Math.round(tempo*10)*ppq/(600*RATE))
    const elapsed=frame*unitsPerFrame
    let lo=0,hi=changes.length
    while (lo+1<hi) {
      const mid=(lo+hi)>>1
      if (changes[mid].elapsed<=elapsed) lo=mid
      else hi=mid
    }
    const point=changes[lo]
    return point.tick+Math.round((elapsed-point.elapsed)/point.micros)
  }
  return {changes,tick}
}

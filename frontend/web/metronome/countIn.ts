import type {Session} from '../session'
import {prepareClick} from './sounds'
import {meterAt,meterMap} from './meterMap'
import {tempoMap,tempoAt} from './tempoMap'

// Start at the active signature's downbeat. Use the actual local tempo even
// when a marker lies below the supported range for the project's base tempo.
export function countIn(doc:Session,cue:number){
  if(!doc.countIn)return
  const map=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const {numerator,denominator,accents}=meterAt(meterMap(map,doc.metronome,doc.meterMarkers),cue)
  const plan=prepareClick(doc.tempo,doc.metronome)
  plan.beatsPerFourMinutes=tempoAt(map,cue)*denominator
  plan.accents=accents
  const frames=Math.round(48000*240*10*numerator*doc.countIn/Math.round(plan.beatsPerFourMinutes*10))
  return {plan,frames}
}

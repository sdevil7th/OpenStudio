import { FRAME_LIMIT } from '../session'
import { checkTempoMarkers, QUARTER, stepAt, tempoMap, validMarkerTempo, type TempoMarker } from '../metronome/tempoMap'
import { barCount,checkMeters,meterMap,resizeMeter,type MeterMarker } from '../metronome/meterMap'
import { defaults } from '../metronome/preferences'
import type { FileMeter, MidiSong } from './midi'

// Analyzed audio already has exact marker and end frames. Keep these until
// rendering or export instead of rounding to MIDI ticks then back to frames.
export interface Passage {
  tempo:number
  markers:TempoMarker[]
  meter:FileMeter
  meters?:MeterMarker[]
  frames:number
}
export interface TimedSong extends MidiSong { passage?:Passage }

export function passageGrid({tempo,markers,meter,meters,frames}:Passage) {
  if (!Number.isSafeInteger(frames) || frames<1 || frames>FRAME_LIMIT || !validMarkerTempo(tempo))
    throw Error('Use up to 30 minutes of audio at 10–300 BPM.')
  if (!Number.isInteger(meter.numerator) || meter.numerator<1 || meter.numerator>32 ||
      ![1,2,4,8,16,32].includes(meter.denominator)) throw Error('Invalid selection meter.')
  checkTempoMarkers(markers,frames)
  if (markers[0]?.frame===0) throw Error('Use a single starting tempo for this selection.')
  const map=tempoMap(tempo,markers)
  if(meters) checkMeters(meters,frames)
  const bars=barCount(map,meterMap(map,resizeMeter(defaults,meter.numerator,meter.denominator),meters),frames)
  if (bars>4096) throw Error('Choose up to 4,096 bars. Split the source before detecting notes.')
  const steps=stepAt(map,frames-1,QUARTER/4)+1
  return {map,bars,steps}
}

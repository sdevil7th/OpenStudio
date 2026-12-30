import type { ClickSettings } from '../metronome/preferences'
import type { Note } from './pattern'

export type Meter=Pick<ClickSettings,'numerator'|'denominator'|'accents'>
export const commonTime:Meter={numerator:4,denominator:4,accents:[true,false,false,false]}

// A guide relative to the pattern's first step. This deliberately
// leaves the version 1 pattern duration, phase and MIDI ticks untouched.
export function position(step:number,meter:Meter=commonTime) {
  const units=step*meter.denominator
  const beat=Math.floor(units/16)
  const index=beat%meter.numerator
  const onBeat=units%16===0
  return {
    bar:Math.floor(beat/meter.numerator)+1,
    beat:index+1,
    onBeat,
    downbeat:onBeat && index===0,
    accent:onBeat && meter.accents[index],
  }
}

// Two validated notes can never share a pitch and start step. This identity
// survives validation, which makes fresh note objects and sorts the pattern.
export const noteKey=(note:Note)=>note.pitch+'/'+note.step
export function noteKeys(notes:Note[]) { return new Set(notes.map(noteKey)) }
export function toggleKey(keys:ReadonlySet<string>,note:Note) {
  const changed=new Set(keys)
  const key=noteKey(note)
  if (!changed.delete(key)) changed.add(key)
  return changed
}

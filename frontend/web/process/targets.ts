import { nearestPitch, scaleMask } from '../pitchClasses'
import type { Note } from './pitch'

// Match desktop's pitch macro. Round first, search two semitones each way,
// and keep the lower scale degree when distances from the rounded note tie.
export function scaleTarget(midi: number, key: number, scale: string) {
  if (!Number.isFinite(midi) || midi < 30 || midi > 86) throw Error('Choose a valid detected pitch.')
  const center = Math.round(midi)
  const target = nearestPitch(center, scaleMask(key,scale))
  if (Math.abs(target-center)>2) throw Error('No nearby scale degree.')
  return target
}

export function snapTargets(notes: Note[], key: number, scale: string, selected?: number) {
  return notes.map((note, index) => (selected === undefined ? !note.bypass : index === selected)
    ? { ...note, target: scaleTarget(note.midi, key, scale) }
    : note)
}

export function relativeTarget(midi: number, cents: number) {
  if (!Number.isFinite(midi) || midi < 30 || midi > 86 || !Number.isInteger(cents) || Math.abs(cents) > 600)
    throw Error('Use an offset between −600 and +600 cents.')
  return midi + cents / 100
}

// Pitch notes are sorted, disjoint and half-open. A tap in a gap selects
// nothing. A backward sweep produces the same contiguous range as a forward one.
export function phraseBounds(notes:Note[],from:number,to:number) {
  const start=Math.min(from,to), end=Math.max(from,to)
  if(!Number.isFinite(start)||!Number.isFinite(end)) return
  let low=0, high=notes.length
  while(low<high) {
    const mid=(low+high)>>1
    if(notes[mid].stop<=start) low=mid+1
    else high=mid
  }
  const first=low
  high=notes.length
  while(low<high) {
    const mid=(low+high)>>1
    if(notes[mid].start<=end) low=mid+1
    else high=mid
  }
  if(first<low) return {first,last:low-1}
}

// Use detections rather than the current target. Re-applying unchanged
// settings cannot compound a shift or create another history entry.
export function correctPhrase(notes:Note[],first:number,last:number,key:number,scale:string,
    center:number,drift?:number) {
  const percent=(n:number)=>Number.isInteger(n) && n>=0 && n<=100
  if (!Number.isInteger(first) || !Number.isInteger(last) || first<0 || last<first || last>=notes.length ||
      !percent(center) || (drift!==undefined && !percent(drift))) throw Error('Choose a phrase and valid correction amounts.')
  let result=notes
  for(let i=first;i<=last;i++){
    const note=notes[i]
    if(note.bypass) continue
    const target=note.midi+(scaleTarget(note.midi,key,scale)-note.midi)*center/100
    const adjust=note.curve && drift!==undefined && (note.drift??0)!==drift
    if(note.target===target && !adjust) continue
    if(result===notes) result=notes.slice()
    result[i]=adjust ? {...note,target,drift} : {...note,target}
  }
  return result
}

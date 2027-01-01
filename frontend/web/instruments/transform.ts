import {planStrum,defaultStrum,type StrumOptions} from '../../src/utils/strum'
import { noteKey, position, type Meter } from './grid'
import {trimGesture} from './mpe'
import { validatePattern, type Pattern, type Note } from './pattern'
import { isStudioKit } from './studioKit'

export interface Transform {
  first: number; last: number; pitch?: number; steps: number; semitones: number
  velocity: number; copy: boolean
  strum?: StrumOptions
  operation?: 'strum' | 'move' | 'reverse' | 'legato' | 'invert' | 'major' | 'minor' | 'fifth' | 'length' | 'accent' | 'ramp'
  length?: number
  selection?: ReadonlySet<string>
  ramp?: {from:number; to:number}
  meter?: Meter
}

export function changeVelocity(n:Note, target:number) {
  const offset=target-n.velocity
  const clamp=(v:number)=>Math.max(1,Math.min(127,v))
  return {...n,velocity:clamp(target),...(n.roll&&{
    roll:n.roll.map(s=>({...s,velocity:clamp(s.velocity+offset)}))
  })}
}

export function transform(pattern: Pattern, change: Transform) {
  const { first, last, pitch, steps, semitones, velocity, copy } = change
  if (![first,last,steps,semitones,velocity].every(Number.isSafeInteger) ||
    first < 0 || first > last || last >= pattern.bars * 16 ||
    Math.abs(steps) >= pattern.bars*16 || Math.abs(semitones) > 71 || Math.abs(velocity) > 126 ||
    (pattern.voice === 'drums' && semitones))
    throw Error('Check the step range and amounts.')
  const matches = (n: Note) => n.step >= first && n.step <= last &&
    (pitch === undefined || pitch === n.pitch) && (!change.selection || change.selection.has(noteKey(n)))
  const selected = pattern.notes.filter(matches)
  if (!selected.length) throw Error('No notes start in this range.')
  if (change.selection && change.selection.size!==selected.length)
    throw Error('Some selected notes changed. Select the notes again.')
  const operation=change.operation ?? 'move'
  if (operation==='move' && !steps && !semitones && !velocity) throw Error('Set an amount before applying.')
  if (pattern.voice==='drums' && !['move','reverse','accent','ramp'].includes(operation))
    throw Error('This operation needs a pitched instrument.')
  if (operation==='length' && (!Number.isInteger(change.length) || change.length!<1 || change.length!>pattern.bars*16))
    throw Error('Choose a note length within this pattern.')
  if (operation==='reverse' && selected.some(n=>n.step+n.length>last+1))
    throw Error('Extend the range to include the complete notes.')
  const ramp=change.ramp
  const start=selected[0].step, span=selected.at(-1)!.step-start
  if (operation==='ramp') {
    if (!span) throw Error('Select notes at two or more different steps.')
    if (!ramp || ![ramp.from,ramp.to].every(v=>Number.isInteger(v) && v>=1 && v<=127))
      throw Error('Use velocities from 1 to 127.')
  }
  const stroke=operation==='strum'?planStrum(selected.map(n=>({
    pitch:n.pitch,velocity:n.velocity,start:n.step*120+(n.delay??0),
    duration:n.length*120-(n.delay??0)-(n.releaseTrim??0),
  })),pattern.tempo*8,change.strum??defaultStrum):undefined
  const pitches=selected.map(n=>n.pitch)
  const mirror=Math.min(...pitches)+Math.max(...pitches)
  const changed = selected.flatMap((n,i) => {
    const note={...n}
    if(stroke){
      const offset=(note.delay??0)+stroke[i].delay
      const stepsLater=Math.floor(offset/120)
      note.step+=stepsLater
      note.length-=stepsLater
      note.velocity=stroke[i].velocity
      if(offset%120)note.delay=offset%120
      else delete note.delay
    }
    switch (operation) {
      case 'reverse': note.step=first+last+1-n.step-n.length; break
      case 'invert': note.pitch=mirror-n.pitch; break
      case 'legato': {
        const next=pattern.notes.find(candidate=>candidate.step>n.step)
        delete note.releaseTrim
        note.length=(next?.step ?? pattern.bars*16)-n.step
        break
      }
      case 'length': delete note.releaseTrim; note.length=change.length!; break
      case 'accent': note.velocity=n.velocity+(position(n.step,change.meter).onBeat ? 16:0); break
      case 'ramp': note.velocity=Math.round(ramp!.from+(ramp!.to-ramp!.from)*(n.step-start)/span); break
    }
    note.step+=steps
    note.pitch+=semitones
    const leveled=changeVelocity({...note,velocity:n.velocity},note.velocity+velocity)
    const intervals=operation==='major' ? [0,4,7] : operation==='minor' ? [0,3,7] : operation==='fifth' ? [0,7] : [0]
    return intervals.map(p=>({...trimGesture(leveled),pitch:note.pitch+p}))
  })
  const lowest = pattern.voice==='drums' && isStudioKit(pattern.starter) ? 22 : 24
  if (changed.some(n => n.step < 0 || n.step+n.length > pattern.bars*16 || n.pitch < lowest || n.pitch > 95))
    throw Error('Notes would fall outside this pattern. Add bars or reduce the change.')
  const others = copy ? pattern.notes : pattern.notes.filter(n => !matches(n))
  const next = validatePattern({ ...pattern, notes: [...others, ...changed] })
  return { next, focus: changed[0], changed, count: changed.length }
}

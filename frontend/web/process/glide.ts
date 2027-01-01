import { pitchHop, type Note } from './pitchRecipe'
import { RATE } from '../session'

export function glideLimit(note:Note) {
  return Math.min(500,20*((note.curve?.length??1)-1))
}

// Express glides as existing 50 Hz bend points. Existing bends outside the
// chosen interval and any phase of a trimmed or split onset stay intact.
export function glide(note:Note,edge:'in'|'out',ms:number,cents:number):Note {
  if (!note.curve || note.bypass || !Number.isInteger(ms) || ms<40 || ms>glideLimit(note) ||
    ms%20 || !Number.isInteger(cents) || Math.abs(cents)>600)
    throw Error('Choose an active note and a glide that fits it.')
  const bend=note.bend?.slice() ?? note.curve.map(()=>0)
  const steps=ms*RATE/1000/pitchHop
  const dir=edge==='in'?-1:1
  const anchor=edge==='in'?steps:bend.length-steps-1
  const base=bend[anchor]
  for(let i=1;i<=steps;i++) {
    const t=i/steps
    bend[anchor+i*dir]=Math.round(base+(cents-base)*t*t*(3-2*t))
  }
  if(!bend.some(Boolean)){
    const next={...note}
    delete next.bend
    return next
  }
  return {...note,bend}
}

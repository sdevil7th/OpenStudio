import { SCALE_DEFINITIONS } from '../src/utils/pianoRollPitch'

// Bits are absolute pitch classes, C through B. Moving the key replaces the
// mask. A valid mask always has a target within six semitones of any pitch.
export function scaleMask(root:number,scale:string) {
  if (!Number.isInteger(root) || root<0 || root>11 || typeof scale!=='string' || !Object.prototype.hasOwnProperty.call(SCALE_DEFINITIONS,scale))
    throw Error('Choose a valid key and scale.')
  let mask=0
  for (const degree of SCALE_DEFINITIONS[scale]) mask |= 1<<((root+degree)%12)
  return mask
}

export function validMask(mask:number) {
  return Number.isInteger(mask) && mask>0 && mask<=0xfff
}

// Allocation-free in the audio worklet. The caller validates the mask once
// per configuration. Match legacy chromatic rounding at exact half steps,
// otherwise choose the lower pitch in a tie.
export function nearestPitch(midi:number,mask:number) {
  if (mask===0xfff) return Math.round(midi)
  let target=0, best=Infinity
  const center=Math.round(midi)
  for(let key=center-6;key<=center+6;key++) {
    if (!(mask & (1<<(key%12)))) continue
    const distance=Math.abs(key-midi)
    if (distance<best) { target=key; best=distance }
  }
  return target
}

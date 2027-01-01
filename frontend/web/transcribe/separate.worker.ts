import { splitNotes,type Guide } from './pitchMask'
import { separate } from './separate'
import type { Sound } from '../session'

self.onmessage = ({data}: MessageEvent<{ samples: Sound; first:number; frames:number; guide?:Guide }>) => {
  try {
    const {samples,first,frames,guide}=data
    const planes=guide ? splitNotes(samples,first,frames,guide) : separate(samples,first,frames)
    const pair='focus' in planes ? [planes.focus,planes.remainder] : [planes.harmonic,planes.percussive]
    self.postMessage({pair},{transfer:pair.flat().map(c=>c.buffer)})
  } catch (e) { self.postMessage({ error:e instanceof Error ? e.message : 'Separation failed.' }) }
}

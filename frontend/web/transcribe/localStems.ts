import { channelsOf, readFrames, type Clip, type Sound } from '../session'
import type { Snapshot } from '../library'
import { stemRoom, type StemReview, type Work } from '../stems'
import { detectPitches } from './index'
import { guidePages,checkRange,type NoteRange } from './pitchMask'
import { pitchName } from '../instruments/pattern'
import { margin, page } from './separate'

interface Output { pair:[Sound,Sound]; error?: string }

export function roomForLocal(state:Snapshot,clip:Clip,budget?:number) {
  const channels = channelsOf(state.media.get(clip.asset)!)
  return stemRoom(state,clip,budget,1,false,channels)
}

// Bound each transfer to one page plus analysis context. No original or
// project-owned ArrayBuffer is detached, even on cancellation.
export async function localStems(state: Snapshot, clip: Clip, { signal, budget, progress }: Work,range?:NoteRange): Promise<StemReview> {
  const room = roomForLocal(state,clip,budget)
  if (room.reason) throw Error(room.reason)
  signal?.throwIfAborted()
  const source = state.media.get(clip.asset)!
  const channels = channelsOf(source)
  let blocks:ReturnType<typeof guidePages>|undefined
  if(range) {
    checkRange(range)
    const notes=await detectPitches(source,clip,{signal,progress:n=>progress?.(n*.6)})
    signal?.throwIfAborted()
    blocks=guidePages(notes,range,clip.length)
  }
  const names=range?['notes '+pitchName(range.low,false)+'–'+pitchName(range.high,false),'remainder']:['harmonic','percussive']
  const slices = names.map(() => Array.from({ length:channels }, (): Blob[] => []))
  let worker:Worker | undefined
  let stop: (() => void) | undefined
  try {
    for (let at = 0; at < clip.length; at += page) {
      signal?.throwIfAborted()
      const n = Math.min(page,clip.length - at)
      const first = Math.min(at,margin)
      const count = first + n + Math.min(margin, clip.length - at - n)
      const samples = await readFrames(source, clip.offset + at - first, count)
      signal?.throwIfAborted()
      // Start after the first asynchronous read so even a worker script
      // load failure has a pending request and a listener to reject it.
      const split = await new Promise<Output>((resolve,reject) => {
        worker ??= new Worker(new URL('./separate.worker.ts',import.meta.url), { type:'module' })
        stop = () => reject(new DOMException('Separation cancelled.','AbortError'))
        signal?.addEventListener('abort',stop,{ once:true })
        worker.onerror = worker.onmessageerror = () => reject(Error('The local separator stopped. Try a shorter selection.'))
        worker.onmessage = ({data}) => resolve(data)
        const guide=blocks && {...range,origin:at,notes:blocks[at/page]}
        worker.postMessage({ samples, first, frames:n, guide }, samples.map(c => c.buffer))
      })
      signal?.removeEventListener('abort',stop!)
      if (split.error) throw Error(split.error)
      for (const i of names.keys()) {
        const planes = split.pair[i]
        if (planes.length !== channels) throw Error('A channel was dropped. No tracks changed.')
        for (const [j,c] of planes.entries()) {
          if (c.length !== n || !(c.buffer instanceof ArrayBuffer) || !c.every(x=>Number.isFinite(x) && Math.abs(x)<=16))
            throw Error('Invalid separation result. No tracks changed.')
          slices[i][j].push(new Blob([c.buffer]))
        }
      }
      progress?.((range ? .6 : 0)+(range ? .4 : 1)*(at+n)/clip.length)
    }
    signal?.throwIfAborted()
    return { source:clip, model:range?'Basic Pitch':'Local', parts:names.map((name,i) => ({
      name, audio:{ kind:'pcm-f32', frames:clip.length, planes:slices[i].map(parts => new Blob(parts)) },
    })) }
  } finally {
    if (stop) signal?.removeEventListener('abort',stop)
    worker?.terminate()
  }
}

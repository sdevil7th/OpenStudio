import { warpAudio } from './stretch'
import type { Anchor } from './map'
import { peaks, type Sound } from '../session'

export interface Request { sound: Sound; map: Anchor[]; semitones:number }
export type Response = { progress:number } | { sound:Sound; before:Float32Array; after:Float32Array } | { error:string }

self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    const sound = warpAudio(data.sound, data.map, data.semitones, progress => self.postMessage({progress}))
    const summary = (source:Sound) => peaks(source, { id:'', name:'', asset:'', offset:0, start:0, length:source[0].length }, 256)
    self.postMessage({sound, before:summary(data.sound), after:summary(sound)}, {transfer:sound.map(s=>s.buffer)})
  } catch (e) {
    self.postMessage({error:e instanceof Error ? e.message : 'Time stretch failed.'})
  }
}

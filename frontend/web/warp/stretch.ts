import type { Sound } from '../session'
import { checkMap, pitchMap, type Anchor } from './recipe'
import { filter, resample } from '../longfiles/wav'

// Waveform-similarity overlap-add at the session's fixed 48 kHz rate.
// Read each grain at its recorded rate. Only the spacing between source
// grains changes. Stereo channels share a single alignment and crossfade.
const overlap = 768, hop = 1200, search = 576
const fade = Float64Array.from({length:overlap}, (_,i)=>0.5 - 0.5*Math.cos(Math.PI*i/(overlap-1)))

function match(input: Sound, output: Sound, at: number, lo: number, hi: number, ideal: number) {
  let best = Math.min(hi, Math.max(lo, ideal)), score = -Infinity
  const compare = (start: number, stride: number) => {
    let dot = 0, energy = 0
    // Sum products per channel so polarity-inverted stereo cannot collapse
    // to a silent mono signal when choosing the best grain.
    for (let c = 0; c < input.length; c++) {
      const src = input[c], dst = output[c]
      for (let i = 0; i < overlap; i+=stride) {
        const a = src[start+i], b = dst[at+i]
        energy += a*a + b*b
        dot += a*b
      }
    }
    const value = (energy > 1e-20 ? 2*dot/energy : 0) - 0.003 * Math.abs(start-ideal)/search
    if (value > score) { score = value; best = start }
  }
  compare(best, 7)
  for (let pos = lo; pos <= hi; pos+=6) compare(pos, 7)
  const near = best
  score = -Infinity
  for (let pos = Math.max(lo, near-6); pos <= Math.min(hi, near+6); pos++) compare(pos, 1)
  return best
}

export function stretch(input: Sound, map: Anchor[], progress?: (n:number)=>void) {
  const frames = input[0]?.length
  const length = checkMap(map, frames)
  if (![1,2].includes(input.length) ||
    input.some(plane=>!(plane instanceof Float32Array) || plane.length !== frames || !plane.every(Number.isFinite)))
    throw Error('Select finite mono or stereo audio.')
  const result = input.map(()=>new Float32Array(length))
  let reported = 0
  for (let k = 1; k < map.length; k++) {
    const begin = map[k-1], end = map[k]
    const source = end.source-begin.source, target = end.target-begin.target
    if (source === target) {
      result.forEach((dst,c)=>dst.set(input[c].subarray(begin.source, end.source),begin.target))
      continue
    }
    // Pin the outermost grains to the source edges. Adjacent segments meet
    // with the original consecutive samples at every interior anchor.
    const steps = Math.round((target-overlap-240)/hop)
    const boundary = (i:number)=>Math.round(i*(target-overlap-240)/steps)
    for (let i = 0; i <= steps; i++) {
      const start = boundary(i)
      const at = begin.target + start
      const count = (i===steps ? target : boundary(i+1)+overlap)-start
      const ideal = begin.source + Math.round((start+count/2)*source/target-count/2)
      // Leave five milliseconds at both ends for the anchored grains alone.
      const left = begin.source+240, right = end.source-count-240
      const center = Math.max(left, Math.min(right, ideal))
      const pos = !i ? begin.source : i===steps ? end.source-count :
        match(input,result,at,Math.max(left,center-search),Math.min(right,center+search),center)
      for (let c = 0; c < input.length; c++) {
        const src = input[c], dst = result[c]
        if (i) for (let j = 0; j < overlap; j++)
          dst[at+j] = dst[at+j]*(1-fade[j]) + src[pos+j]*fade[j]
        const skip = i ? overlap : 0
        dst.set(src.subarray(pos+skip,pos+count),at+skip)
      }
      const percent = Math.floor(at * 100 / length)
      if (percent > reported) { reported = percent; progress?.(percent) }
    }
  }
  progress?.(100)
  return result
}

// The worker owns the resampled buffers. User media and the A/B original
// stay untouched. The same anti-aliasing kernel and clock serve both channels.
export function warpAudio(input:Sound, points:Anchor[], semitones:number, progress?:(n:number)=>void) {
  if (semitones===0) return stretch(input,points,progress)
  const frames=input[0]?.length
  checkMap(points,frames)
  if (![1,2].includes(input.length) || input.some(ch=>!(ch instanceof Float32Array) || ch.length!==frames))
    throw Error('Select mono or stereo audio.')
  const map=pitchMap(points,semitones)
  const ratio=2**(semitones/12)
  const kernel=filter(ratio)
  const converted=input.map((channel,i)=>{
    const samples=resample(channel,0,0,map[map.length-1].source,ratio,kernel,1)
    progress?.(Math.floor(25*(i+1)/input.length))
    return samples
  })
  return stretch(converted,map,n=>progress?.(25+Math.floor(.75*n)))
}

import { enabledInsert, initialChain, readChain, type Chain } from './chain'
import type { Devices } from './devices'
import { gate, limit } from './dynamics'
import { modulate, saturate } from './colour'
import { RATE, type Sound } from '../session'

export const rackDefaults = {
  bass: 0, mid: 0, treble: 0, threshold: 0, ratio: 4,
  delay: 0, time: 280, feedback: 30, room: 0, decay: 1.4, output: 0,
}
export type Rack = typeof rackDefaults & Devices

// Three RBJ peaking filters, transposed direct form II. A flat band is an
// explicit bypass, so the default rack introduces no numerical residue.
function band(plane: Float32Array, hz: number, gain: number) {
  if (!gain) return
  const w = 2 * Math.PI * hz / RATE
  const alpha = Math.sin(w) / (2 * 0.75), a = 10 ** (gain / 40)
  const norm = 1 / (1 + alpha / a)
  const b0 = (1 + alpha * a) * norm, b1 = -2 * Math.cos(w) * norm
  const b2 = (1 - alpha * a) * norm, a2 = (1 - alpha / a) * norm
  let z1 = 0, z2 = 0
  for (let i = 0; i < plane.length; i++) {
    const input = plane[i], output = b0 * input + z1
    z1 = b1 * (input - output) + z2
    z2 = b2 * input - a2 * output
    plane[i] = output
  }
}

// Stereo-linked peak compressor with a 5 ms attack and 90 ms release.
function compress(planes: Sound, db: number, ratio: number) {
  if (!db || ratio === 1) return
  const attack = Math.exp(-1 / (RATE * 0.005)), release = Math.exp(-1 / (RATE * 0.09))
  const threshold = 10 ** (db / 20)
  let gain = 1
  for (let i = 0; i < planes[0].length; i++) {
    const peak = Math.max(Math.abs(planes[0][i]), Math.abs(planes[1]?.[i] ?? 0))
    const target = peak > threshold ? (threshold / peak) ** (1 - 1 / ratio) : 1
    gain = target + (gain - target) * (target < gain ? attack : release)
    planes[0][i] *= gain
    if (planes[1]) planes[1][i] *= gain
  }
}

// Schroeder room. Damped combs in parallel followed by two all-pass stages.
function room(plane: Float32Array, wet: number, seconds: number, channel: number) {
  const delays = [1429, 1559, 1699, 1823, 557, 439].map(n => new Float32Array(n + 23 * channel))
  const memory = new Float64Array(4)
  const feedback = delays.map(d => 0.001 ** (d.length / (seconds * RATE)))
  for (let i = 0; i < plane.length; i++) {
    let sample = 0
    for (let k = 0; k < 4; k++) {
      const line = delays[k], at = i % line.length, delayed = line[at]
      memory[k] += 0.72 * (delayed - memory[k])
      line[at] = plane[i] + memory[k] * feedback[k]
      sample += delayed * 0.25
    }
    for (let k = 4; k < 6; k++) {
      const line = delays[k], at = i % line.length
      const y = line[at] - 0.5 * sample
      line[at] = sample + y * 0.5
      sample = y
    }
    plane[i] += wet * (sample - plane[i])
  }
}

function echo(plane: Float32Array, rack: Rack) {
  if (!rack.delay) return
  const line = new Float32Array(Math.round(RATE * rack.time / 1000))
  for (let i = 0; i < plane.length; i++) {
    const at = i % line.length, delayed = line[at]
    line[at] = plane[i] + delayed * rack.feedback / 100
    plane[i] += delayed * rack.delay / 100
  }
}

// Slots own their parameters independently of position. Each enabled stage
// consumes the previous one's output, with protection only at the very end.
export function processRack(sound: Sound, rack: Rack, chain: Chain = initialChain(rack),
  files: { amp?(): void; cabinet?(): void } = {}) {
  let limiting: number | undefined
  const { branch, nested, order } = readChain(chain,rack)
  // The inner blend closes first. Inserts run once, at their original
  // input index, including limiter lookahead. Echo and IR predelay remain
  // intentional parts of the wet signal.
  const active = order.filter(key => enabledInsert(chain, key) &&
    (key !== 'amp' || !!files.amp) && (key !== 'cabinet' || !!files.cabinet))
  const paths=[branch,nested].flatMap(path=>{
    if(!path || path.wet===0 || path.wet===100)return []
    const first=order.indexOf(path.first),last=order.indexOf(path.last)
    if(!active.some(key=>order.indexOf(key)>=first && order.indexOf(key)<=last))return []
    return [{path,dry:undefined as Sound|undefined}]
  })
  // Bound both snapshots together to the old two-minute stereo allowance.
  // Check before running any stage, even if it precedes both branch starts.
  if(paths.length && sound[0].length>RATE*120)
    throw Error('Split the clip into sections up to two minutes for parallel effects.')
  if(paths.length*sound.length*sound[0].length>RATE*240)
    throw Error('Use up to one minute of stereo audio for two parallel blends, or set one path to 0 or 100%.')
  for (const insert of order) {
    for(const item of paths)if(item.path.first===insert)item.dry=sound.map(c=>c.slice())
    if (active.includes(insert)) switch (insert) {
      case 'gate': gate(sound,rack.gate!); break
      case 'saturator': for (const plane of sound) saturate(plane,rack.saturator!); break
      case 'modulation': modulate(sound,rack.modulation!); break
      case 'limiter': limiting = limit(sound,rack.limiter!); break
      case 'amp': files.amp?.(); break
      case 'cabinet': files.cabinet?.(); break
      case 'eq':
        for (const plane of sound) {
          band(plane, 100, rack.bass)
          band(plane, 1200, rack.mid)
          band(plane, 7500, rack.treble)
        }
        break
      case 'compressor': compress(sound, rack.threshold, rack.ratio); break
      case 'delay': sound.forEach(plane => echo(plane, rack)); break
      case 'room':
        if (rack.room) sound.forEach((plane, ch) => room(plane, rack.room / 100, rack.decay, ch))
        break
      case 'output':
        if (rack.output) {
          const gain = 10 ** (rack.output / 20)
          for (const plane of sound)
            for (let i = 0; i < plane.length; ++i) plane[i] *= gain
        }
        break
    }
    for(let i=paths.length-1;i>=0;i--) {
      const {path,dry}=paths[i]
      if(!dry || path.last!==insert)continue
      const wet=path.wet/100
      for (let ch = 0; ch < sound.length; ch++) {
        const input = dry[ch], processed = sound[ch]
        for (let i = 0; i < input.length; i++) processed[i] = input[i] + wet * (processed[i] - input[i])
      }
      paths[i].dry=undefined
    }
  }
  return limiting
}

// A single constant attenuation across channels avoids clipping the stored
// signal. Report the exact applied gain to the user before they commit.
export function protect(sound: Sound) {
  let peak = 0
  for (const plane of sound)
    for (let i = 0; i < plane.length; i++) peak = Math.max(Math.abs(plane[i]), peak)
  if (!Number.isFinite(peak)) throw Error('The rendered signal is invalid. Your clip is unchanged.')
  if (peak <= 1) return 0
  for (const plane of sound)
    for (let i = 0; i < plane.length; i++) plane[i] /= peak
  return -20 * Math.log10(peak)
}

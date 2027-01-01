import { RATE, type Sound } from '../session'
import type { defaults } from './devices'
import { bandpass } from './dynamics'

// Half-sample phase of a Hann-windowed half-band FIR. The integer phase
// passes through unchanged. Oversample only the nonlinear part at 2x.
const half = Float64Array.from({length:8}, (_,j) => {
  const t = j - 3.5
  return Math.sin(Math.PI * t) / (Math.PI * t) * (.5 + .5 * Math.cos(Math.PI * t / 4))
})
const dc = half.reduce((sum,v) => sum + v, 0)
for (let j = 0; j < half.length; j++) half[j] /= dc

function shape(x: number, type: number) {
  switch (type) {
    case 0: return Math.tanh(x)
    case 1: return Math.tanh(x + .35) - Math.tanh(.35)
    case 2: return Math.max(-1,Math.min(x,1))
    default: return 1 - Math.abs((x + 1) - 4 * Math.floor((x + 1) / 4) - 2)
  }
}

export function saturate(plane: Float32Array, s: typeof defaults.saturator) {
  if (!s.mix) return
  const drive = 10 ** (s.drive / 20), output = 10 ** (s.output / 20), mix = s.mix / 100
  const filter = bandpass(s.lowCut,s.tone)
  const odd = new Float64Array(8)
  // Pad both ends with silence, align the downsampling filter to sample i
  // and retain the next eight half phases. Future taps never read a value
  // already overwritten by the in-place print.
  for (let i = -7; i < plane.length; i++) {
    let midpoint = 0
    for (let j = 0; j < 8; j++) midpoint += (plane[i+j] ?? 0) * half[j]
    odd[(i+7)&7] = shape(midpoint * drive,s.type)
    if (i < 0) continue
    const dry = plane[i]
    let wet = shape(dry * drive,s.type)
    for (let j = 0; j < 8; j++) wet += odd[(i+j)&7] * half[j]
    plane[i] = dry + (filter(wet * .5) * output - dry) * mix
  }
}

type Modulation = typeof defaults.modulation

function wave(phase: number, shape: number) {
  return shape ? 2 * Math.abs(2 * (phase - Math.floor(phase)) - 1) - 1 :
    Math.sin(2 * Math.PI * phase)
}

export function modulate(sound: Sound, m: Modulation) {
  if (!m.mix) return
  const dry = m.mix === 100 ? 0 : Math.cos(m.mix * Math.PI / 200)
  const wet = Math.sin(m.mix * Math.PI / 200)
  const depth = m.depth / 100, feedback = m.feedback / 100
  const rate = m.rate / RATE, stages = 2 * m.voices
  const center = RATE * (m.mode === 1 ? .00275 : .0135)
  const sweep = RATE * (m.mode === 1 ? .0022 : .0065) * depth
  for (let ch = 0; ch < sound.length; ch++) {
    const plane = sound[ch], start = ch * m.spread / 200
    let previous = 0
    if (m.mode === 2) {
      const memory = new Float64Array(stages)
      for (let i = 0; i < plane.length; i++) {
        const frequency = 2100 + 1900 * depth * wave(start + rate * i,m.shape)
        const w = Math.tan(Math.PI * frequency / RATE)
        const k = (w - 1) / (w + 1)
        let x = plane[i] + feedback * previous
        for (let stage = 0; stage < stages; stage++) {
          const y = k * x + memory[stage]
          memory[stage] = x - k * y
          x = y
        }
        previous = x
        plane[i] = dry * plane[i] + wet * x
      }
      continue
    }
    // Linear fractional taps remain a convex blend. At most 20 ms
    // (960 samples) of source at 48 kHz fits inside this circular delay.
    const line = new Float64Array(1024)
    for (let i = 0; i < plane.length; i++) {
      const phase = start + rate * i
      line[i & 1023] = plane[i] + feedback * previous
      let sum = 0
      for (let v = 0; v < m.voices; v++) {
        const delay = center + sweep * wave(phase + v / (m.voices + 1),m.shape)
        const whole = Math.floor(delay), at = i - whole, a = line[at & 1023]
        sum += a + (line[(at-1) & 1023] - a) * (delay - whole)
      }
      previous = sum / m.voices
      plane[i] = dry * plane[i] + wet * previous
    }
  }
}

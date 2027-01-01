import { RATE, type Sound } from '../session'
import type { defaults } from './devices'

const gain = (db: number) => 10 ** (db / 20)
const pole = (ms: number) => Math.exp(-1000 / (ms * RATE))

// Matched-pole 6 dB/octave filters. The outer settings bypass each filter.
// Per-channel state belongs to one print. No state crosses a clip boundary.
export function bandpass(low: number, high: number) {
  const hp = low === 20 ? 1 : Math.exp(-2 * Math.PI * low / RATE)
  const lp = high === 20000 ? 0 : Math.exp(-2 * Math.PI * high / RATE)
  let bass = 0, output = 0
  return (sample: number) => {
    bass += (sample - bass) * (1 - hp)
    output += (sample - bass - output) * (1 - lp)
    return output
  }
}

// The soft knee matches OpenStudioGate::expansionGainDb. Return a linear
// amplitude multiplier bounded by the same range as the closed gate.
export function expansion(relativeDb: number, ratio: number, knee: number, range: number) {
  const distance = relativeDb - knee / 2
  const db = relativeDb < -knee / 2 ? relativeDb :
    knee && distance < 0 ? -distance * distance / (2 * knee) : 0
  return gain(Math.max(range, (ratio - 1) * db))
}

export function gate([left,right]: Sound, g: typeof defaults.gate) {
  if (g.mix === 0 || g.range === 0 || g.mode === 1 && g.ratio === 1) return
  const filterL = bandpass(g.lowCut,g.highCut), filterR = bandpass(g.lowCut,g.highCut)
  const attack = pole(g.attack), release = pole(g.release), hold = Math.round(g.hold * RATE / 1000)
  const openAt = gain(g.threshold), closeAt = gain(g.threshold - g.hysteresis)
  const floor = gain(g.range), wet = g.mix / 100, rms = pole(18), decay = pole(2)
  let power = 0, level = 0, scale = floor, open = false, remaining = 0
  for (let i = 0; i < left.length; i++) {
    // Link by the larger peak or mean energy. Opposite polarities must not
    // disappear in the detector, and the key filters never color the dry path.
    const a = filterL(left[i]), b = right ? filterR(right[i]) : a
    if (g.detector === 1) {
      power += ((a*a + b*b) / 2 - power) * (1 - rms)
      level = Math.sqrt(power)
    } else {
      const peak = Math.max(Math.abs(a),Math.abs(b))
      level = peak >= level ? peak : peak + (level - peak) * decay
    }
    let target: number
    if (g.mode === 1) {
      target = expansion(20 * Math.log10(Math.max(level, 1e-8)) - g.threshold, g.ratio, g.knee, g.range)
    } else {
      if (level >= (open ? closeAt : openAt)) {
        remaining = hold
        open = true
      } else if (remaining) remaining--
      else open = false
      target = open ? 1 : floor
    }
    scale = target + (scale - target) * (target > scale ? attack : release)
    const applied = 1 + (scale - 1) * wet
    left[i] *= applied
    if (right) right[i] *= applied
  }
}

// A sample-peak limiter. A peak at j needs reduction a[j] = 1-threshold/peak.
// Ramp toward that reduction at no more than 1/(lookahead+1) per frame.
// A decreasing deque of these ramps gives the largest current demand in
// amortized constant time, including the first and final samples. Reading
// ahead in the untouched input means no delay or truncation in the print.
export function limit([left,right]: Sound, l: typeof defaults.limiter) {
  const threshold = gain(l.threshold), makeup = gain(l.ceiling) / threshold
  const release = pole(l.release), ahead = Math.round(l.lookahead * RATE / 1000)
  const size = ahead + 1, times = new Int32Array(size), amounts = new Float64Array(size)
  let head = 0, count = 0, next = 0, reduction = 0, maximum = 0
  for (let i = 0; i < left.length; i++) {
    if (count && times[head] < i) { head = (head + 1) % size; count-- }
    while (next <= i + ahead && next < left.length) {
      const peak = Math.max(Math.abs(left[next]), Math.abs(right?.[next] ?? 0))
      if (peak > threshold) {
        const required = 1 - threshold / peak
        while (count) {
          const end = (head + count - 1) % size
          if (amounts[end] > required - (next - times[end]) / size) break
          count--
        }
        const at = (head + count) % size
        times[at] = next
        amounts[at] = required
        count++
      }
      next++
    }
    const target = count ? amounts[head] - (times[head] - i) / size : 0
    reduction = Math.max(target, reduction * release)
    maximum = Math.max(maximum, reduction)
    const scale = (1 - reduction) * makeup
    left[i] *= scale
    if (right) right[i] *= scale
  }
  return maximum ? -20 * Math.log10(Math.max(1 - maximum, 1e-8)) : 0
}

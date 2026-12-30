import { transform } from '../fft'
import type { Sound } from '../session'

// Time/frequency median masks. Carry enough real context on either side of a
// page to match a single continuous STFT. Zero padding is only at clip edges.
const size = 2048
const hop = size / 4
const radius = 4
const bins = size / 2 + 1
const window = Float64Array.from({ length:size }, (_,i) => .5 - .5 * Math.cos(2 * Math.PI * i / size))
export const margin = size - hop + radius * hop
export const page = 65536

function median(a: Float64Array) {
  for (let i = 1; i < a.length; i++) {
    const v = a[i]
    let j = i
    while (j > 0 && a[j - 1] > v) { a[j] = a[j - 1]; j-- }
    a[j] = v
  }
  return a[radius]
}

export function separate(samples: Sound, first: number, frames: number) {
  if (![1,2].includes(samples.length) || !Number.isInteger(first) || !Number.isInteger(frames) ||
    first < 0 || first > margin || frames < 1 || frames > page ||
    samples.some(c => c.length !== samples[0].length || c.length < first + frames ||
      c.length > frames + 2 * margin || !c.every(x => Number.isFinite(x) && Math.abs(x) <= 16)))
    throw Error('Invalid audio window for harmonic separation.')
  const count = Math.ceil(frames / hop) + 3
  const energy = Array.from({ length:count + 2 * radius }, () => new Float64Array(bins))
  const real = new Float64Array(size), imag = new Float64Array(size)
  const harmonic = samples.map(() => new Float32Array(frames))
  function analyze(plane: Float32Array, base: number) {
    imag.fill(0)
    for (let i = 0; i < size; i++) real[i] = window[i] * (plane[i + base] ?? 0)
    transform(real,imag)
  }
  // A linked mask preserves the same gain at each stereo bin, even for
  // opposite-polarity material. No stereo summing before analysis.
  for (let t = 0; t < energy.length; t++) for (const channel of samples) {
    analyze(channel, first - margin + t * hop)
    for (let k = 0; k < bins; k++) energy[t][k] += real[k] ** 2 + imag[k] ** 2
  }
  const freq = new Float64Array(2 * radius + 1), time = freq.slice(), mask = new Float64Array(bins)
  for (let t = 0; t < count; t++) {
    const base = (t - 3) * hop
    for (let k = 0; k < bins; k++) {
      for (let j = 0; j < time.length; j++) {
        time[j] = energy[t + j][k]
        freq[j] = energy[t + radius][Math.max(0,Math.min(k + j - radius,bins - 1))]
      }
      const sustained = median(time), transient = median(freq)
      mask[k] = sustained / (sustained + transient + 1e-24)
    }
    for (let ch = 0; ch < samples.length; ch++) {
      analyze(samples[ch],first + base)
      for (let i = 0; i < size; i++) {
        const gain = mask[Math.min(i,size-i)]
        real[i] *= gain
        imag[i] *= gain
      }
      transform(real,imag,true)
      // Four periodic Hann windows offset by N/4 give a sum of squares of 1.5.
      for (let i = Math.max(0,-base); i < Math.min(size,frames-base); i++)
        harmonic[ch][i + base] += real[i] * window[i] / (1.5 * size)
    }
  }
  const percussive = harmonic.map((plane,ch) => plane.map((v,i) => samples[ch][i+first] - v))
  return { harmonic, percussive }
}

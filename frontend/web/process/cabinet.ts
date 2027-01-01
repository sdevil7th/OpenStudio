import { transform } from '../fft'
import type { Sound } from '../session'

// Offline overlap-add. Use one FFT for the impulse per channel. A hop holds
// at least as many frames as the IR, so only one block of carry is needed.
export function checkIR(ir: Sound) {
  if (![1,2].includes(ir.length) || !ir[0].length || ir[0].length > 24000 ||
      ir.some(plane => plane.length !== ir[0].length ||
        !plane.every(x => Number.isFinite(x) && Math.abs(x) <= 16) || !plane.some(x => Math.abs(x) > 1e-7)))
    throw Error('Choose a non-silent mono or stereo PCM WAV impulse up to 500 ms.')
}

export function cabinet(sound: Sound, ir: Sound, mix: number) {
  checkIR(ir)
  if (!Number.isFinite(mix) || mix < 0 || mix > 100) throw Error('Invalid cabinet mix.')
  if (!mix) return
  const wet = mix / 100
  const hop = 2 ** Math.ceil(Math.log2(Math.max(256, ir[0].length)))
  const n = hop * 2
  const hr = new Float64Array(n), hi = new Float64Array(n)
  const real = new Float64Array(n), imag = new Float64Array(n), tail = new Float64Array(hop)
  for (const [ch, samples] of sound.entries()) {
    if (ch === 0 || ir.length === 2) {
      hr.fill(0)
      hi.fill(0)
      hr.set(ir[ch])
      transform(hr,hi)
    }
    tail.fill(0)
    for (let start = 0; start < samples.length; start += hop) {
      const count = Math.min(hop, samples.length - start)
      real.fill(0)
      imag.fill(0)
      real.set(samples.subarray(start,start + count))
      transform(real,imag)
      for (let i = 0; i < n; i++) {
        const a = real[i], b = imag[i]
        real[i] = a * hr[i] - b * hi[i]
        imag[i] = a * hi[i] + b * hr[i]
      }
      transform(real,imag,true)
      for (let i = 0; i < count; i++) {
        samples[start+i] = (1-wet) * samples[start+i] + wet * (real[i] + tail[i]) / n
        tail[i] = real[i+hop]
      }
    }
  }
}

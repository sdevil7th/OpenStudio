import { FRAME_LIMIT, PROJECT_LIMIT, RATE, type DiskSound } from '../session'
import { cooperate, readBytes } from './io'

interface Format {
  validBits?: number
  channels: number
  rate: number
  stride: number
  sample: (input: DataView, offset: number) => number
}
interface Wave extends Format { start: number; frames: number }

function check(ok: unknown, message = 'Malformed or truncated WAV file.'): asserts ok {
  if (!ok) throw Error(message)
}

function tag(bytes: Uint8Array, offset = 0) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}

function readFormat(bytes: Uint8Array<ArrayBuffer>): Format | null {
  const input = new DataView(bytes.buffer)
  let type = input.getUint16(0, true)
  const channels = input.getUint16(2, true)
  const rate = input.getUint32(4, true)
  const stride = input.getUint16(12, true)
  const bits = input.getUint16(14, true)
  if (type === 0xfffe) {
    // WAVEFORMATEXTENSIBLE, with PCM or IEEE_FLOAT subformat and left-aligned sample bits.
    check(bytes.length >= 40 && input.getUint16(16, true) >= 22)
    check(input.getUint16(18, true) <= bits)
    const tail = [0,0,16,0,128,0,0,170,0,56,155,113]
    if (!tail.every((v, i) => bytes[28+i] === v)) return null
    type = input.getUint32(24, true)
  }
  if (type !== 1 && type !== 3) return null
  check(channels === 1 || channels === 2, 'Choose a mono or stereo WAV file.')
  check(rate >= 8000 && rate <= 384000, 'Unsupported WAV sample rate.')
  check(stride === channels * bits / 8 && input.getUint32(8, true) === stride * rate)
  let sample: Format['sample']
  if (type === 3 && bits === 32) sample = (v, at) => v.getFloat32(at, true)
  else if (type === 3 && bits === 64) sample = (v, at) => v.getFloat64(at, true)
  else if (type === 1 && bits === 8) sample = (v, at) => (v.getUint8(at) - 128) / 128
  else if (type === 1 && bits === 16) sample = (v, at) => v.getInt16(at, true) / 32768
  else if (type === 1 && bits === 24) sample = (v, at) =>
    (v.getUint16(at, true) + v.getInt8(at + 2) * 65536) / 8388608
  else if (type === 1 && bits === 32) sample = (v, at) => v.getInt32(at, true) / 2147483648
  else throw Error('Unsupported WAV sample depth.')
  return { channels, rate, stride, sample, validBits:input.getUint16(0,true)===0xfffe?input.getUint16(18,true):bits }
}

async function locate(file: Blob, signal?: AbortSignal): Promise<Wave | null> {
  if (file.size < 12) return null
  const header = await readBytes(file, 0, 12, signal)
  if (tag(header) !== 'RIFF' || tag(header, 8) !== 'WAVE') return null
  const end = 8 + new DataView(header.buffer).getUint32(4, true)
  check(end === file.size)
  let format: Format | undefined, start = 0, length = 0
  let chunks = 0
  for (let at = 12; at < end;) {
    check(++chunks <= 4096, 'Too many WAV metadata chunks.')
    const chunk = await readBytes(file, at, 8, signal)
    const size = new DataView(chunk.buffer).getUint32(4, true)
    at += 8
    check(at + size <= end)
    switch (tag(chunk)) {
      case 'fmt ': {
        check(!format && size >= 16)
        const value = readFormat(await readBytes(file, at, Math.min(40, size), signal))
        if (value === null) return null
        format = value
        break
      }
      case 'data':
        check(!start && size > 0)
        start = at
        length = size
        break
    }
    // Some encoders omit the final padding byte on odd length mono PCM8.
    at += size
    if (at < end && (size & 1)) at++
  }
  check(format && start && length % format.stride === 0)
  return { ...format, start, frames: length / format.stride }
}

// A normalized, windowed sinc for each fractional phase. Stretch the support
// and lower the cutoff when downsampling. The absolute output frame selects
// the phase, so no floating cursor or filter reset accumulates at a boundary.
const phases = 1024
export function filter(ratio: number) {
  const cutoff = Math.min(1, 1 / ratio)
  const radius = Math.ceil(16 / cutoff)
  const length = radius * 2
  const taps = new Float32Array((phases + 1) * length)
  for (let phase = 0; phase <= phases; ++phase) {
    let total = 0
    const base = phase * length
    for (let i = 0; i < length; ++i) {
      const x = i - radius + 1 - phase / phases
      const w = .42 + .5 * Math.cos(Math.PI * x / radius) + .08 * Math.cos(2 * Math.PI * x / radius)
      const a = Math.PI * x * cutoff
      const gain = w * (a === 0 ? 1 : Math.sin(a) / a)
      taps[base + i] = gain
      total += gain
    }
    for (let i = 0; i < length; ++i) taps[base + i] /= total
  }
  return { taps, radius, length }
}

export function resample(input: Float32Array, srcStart: number, outStart: number, count: number,
  rate: number, kernel: ReturnType<typeof filter>, outputRate=RATE) {
  const { taps, length, radius } = kernel
  const result = new Float32Array(count)
  for (let n = 0; n < count; ++n) {
    const pos = (outStart + n) * rate / outputRate
    const center = Math.floor(pos)
    const base = Math.round((pos - center) * phases) * length
    const first = center + 1 - radius - srcStart
    let sum = 0
    if (first >= 0 && first + length <= input.length) {
      for (let i = 0; i < length; ++i) sum += input[first+i] * taps[base+i]
    } else {
      for (let i = 0; i < length; ++i) sum += input[Math.max(0, Math.min(first+i, input.length - 1))] * taps[base+i]
    }
    result[n] = sum
    check(Number.isFinite(result[n]), 'Invalid resampled WAV value.')
  }
  return result
}

/** Decode uncompressed WAV in bounded windows. Unsupported containers or codecs
 * return null for the caller's size-limited general audio decoder. */
export async function decodeWav(file: Blob, signal?: AbortSignal, preparedMix = false, maxFrames=FRAME_LIMIT): Promise<DiskSound | null> {
  signal?.throwIfAborted()
  const wave = await locate(file, signal)
  if (!wave) return null
  const { channels, rate, stride, sample, start } = wave
  if (preparedMix) check(channels === 2 && rate === RATE, 'Choose the stereo 48 kHz StudioMix WAV.')
  let audible = false
  const frames = Math.round(wave.frames * RATE / rate)
  if(maxFrames<FRAME_LIMIT) check(frames<=maxFrames, 'Choose a WAV up to '+maxFrames/RATE+' seconds.')
  check(frames > 0 && frames <= FRAME_LIMIT && frames * channels * 4 <= PROJECT_LIMIT,
    'This WAV exceeds the session duration or source limit.')
  const perChannel = stride / channels
  const kernel = rate !== RATE ? filter(rate / RATE) : null
  const margin = kernel?.radius ?? 0
  const chunk = Math.floor(65536 / Math.max(1, rate / RATE))
  const parts: Blob[][] = Array.from({ length: channels }, () => [])
  const pause = cooperate(signal)
  for (let at = 0; at < frames; at += chunk) {
    const count = Math.min(frames - at, chunk)
    const first = Math.max(0, Math.floor(at * rate / RATE) - margin)
    const end = Math.min(wave.frames, Math.ceil((at + count) * rate / RATE) + margin)
    const bytes = await readBytes(file, start + first * stride, (end - first) * stride, signal)
    const input = new DataView(bytes.buffer)
    for (let ch = 0; ch < channels; ++ch) {
      const plane = new Float32Array(end - first)
      for (let p = 0; p < plane.length; ++p) {
        plane[p] = sample(input, p * stride + ch * perChannel)
        check(Number.isFinite(plane[p]), 'Invalid WAV sample.')
        if (preparedMix) {
          check(Math.abs(plane[p]) <= 1, 'Lower the desktop master to avoid clipping and prepare a new mix.')
          if (plane[p] !== 0) audible = true
        }
      }
      const out = kernel ? resample(plane, first, at, count, rate, kernel) : plane
      parts[ch].push(new Blob([out]))
    }
    await pause()
  }
  if (preparedMix) check(audible, 'The mix is silent. Check mute and routing on desktop.')
  return { kind: 'pcm-f32', frames, planes: parts.map(parts => new Blob(parts)) }
}

/** Validate the original file for delivery without decoding or converting it. */
export async function deliveryFormat(file:Blob,signal:AbortSignal) {
  check(file.size<=518400000+8388608,'Choose a WAV with up to 30 minutes of audio and 8 MiB of metadata.')
  const format=await locate(file,signal)
  if(!format || format.channels!==2 || format.validBits!==format.stride*4 ||
    file.size-format.frames*format.stride>8388608 || ![44100,48000].includes(format.rate) ||
    ![4,6].includes(format.stride) || format.frames>format.rate*1800)
    throw Error('Choose a stereo 16- or 24-bit PCM WAV at 44.1 or 48 kHz, up to 30 minutes.')
  return {rate:format.rate,bits:format.stride*4,frames:format.frames,offset:format.start,length:format.stride*format.frames}
}

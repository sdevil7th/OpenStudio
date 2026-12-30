import { FRAME_LIMIT, PROJECT_LIMIT, RATE, type DiskSound } from '../session'
import { cooperate, readBytes } from './io'
import { filter, locate, resample } from '../../src/utils/uncompressedWave'
export { filter, resample } from '../../src/utils/uncompressedWave'

function check(ok: unknown, message = 'Malformed or truncated WAV file.'): asserts ok {
  if (!ok) throw Error(message)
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

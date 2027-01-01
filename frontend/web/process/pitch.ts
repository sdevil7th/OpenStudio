import { RATE, type Sound } from '../session'
import { checkNotes, changesPitch, pitchHop, type Note } from './pitchRecipe'
import { moveContour } from './pitchMotion'
export type { Note } from './pitchRecipe'
export const hop = pitchHop
const down = 6, sampleRate = RATE / down, span = 224, maxLag = 115
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
export function label(midi: number) {
  const n = Math.round(midi)
  return ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][n % 12] + (Math.floor(n / 12) - 1)
}

// YIN cumulative mean normalized difference at 8 kHz, 20 ms steps. Keep a
// confidence gate rather than inventing notes during silence or consonants.
function frame(audio: Float32Array, start: number, scores: Float64Array) {
  let energy = 0, sum = 0
  for (let i = 0; i < span; i++) {
    const x = audio[start + i]
    energy += x * x
    sum += x
  }
  if (energy - sum * sum / span < span * 0.000004) return 0
  let total = 0
  for (let lag = 1; lag <= maxLag; ++lag) {
    let diff = 0
    for (let i = start; i < start + span; ++i) {
      const d = audio[i] - audio[i + lag]
      diff += d * d
    }
    total += diff
    scores[lag] = total > 0 ? lag * diff / total : 1
    if (lag < 9 || scores[lag - 1] >= 0.15 || scores[lag] < scores[lag - 1]) continue
    const a = scores[lag - 2], b = scores[lag - 1], c = scores[lag]
    const correction = Math.max(-0.5, Math.min(0.5, (a - c) / (2 * (a + c - 2 * b) || 1)))
    return 69 + 12 * Math.log2(sampleRate / (lag - 1 + correction) / 440)
  }
  return 0
}

export function analyze(sound: Sound): Note[] {
  const frames = sound[0].length
  const mono = new Float32Array(Math.floor(frames / down))
  for (const plane of sound) {
    for (let i = 0; i < mono.length; ++i) {
      let sum = 0
      for (let j = 0; j < down; ++j) sum += plane[i * down + j]
      mono[i] += sum / (down * sound.length)
    }
  }
  const notes: Note[] = []
  const scores = new Float64Array(maxLag + 1)
  let values: number[] = [], center = 0, start = 0
  function finish(stop: number) {
    if (values.length >= 3) {
      const midi = values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)]
      if (midi >= 30 && midi <= 86) notes.push({ start, stop, midi, target: Math.round(midi),
        curve:values.map(value=>Math.round(100*(value-midi))) })
    }
    values = []
    center = 0
  }
  const last = mono.length - span - maxLag
  if (last < 0) return []
  for (let pos = 0; pos < frames; pos += hop) {
    const midi = frame(mono, Math.max(0, Math.min(last, (pos - hop / 2) / down)), scores)
    if (!midi || Math.abs(midi - center) > 0.72) finish(pos)
    if (midi) {
      if (!values.length) start = pos
      values.push(midi)
      center += (midi - center) / values.length
    }
  }
  finish(frames)
  return notes
}

// Pitch-synchronous overlap-add. Read whole-period offsets, preserve elapsed
// time and use identical grain positions in both channels. Static shifts use
// the note center. Drift or vibrato edits follow the individual pitch marks.
export function correct(sound: Sound, notes: Note[], strength: number) {
  if (!Number.isFinite(strength) || strength < 0 || strength > 100) throw Error('Invalid correction strength.')
  if (![1,2].includes(sound.length) || sound.some(plane=>plane.length!==sound[0].length))
    throw Error('Expected mono or stereo audio.')
  checkNotes(notes,sound[0].length)
  if (!strength) return
  for (const note of notes) {
    if (!changesPitch(note)) continue
    if (note.curve && (note.bend?.some(Boolean) || note.drift || (note.vibrato??100)!==100)) {
      moveContour(note,strength,sound,RATE)
      continue
    }
    const { midi,target,start,stop } = note
    const length = stop - start, shift = (target - midi) * strength / 100
    const blend = (note.blend??10)*RATE/1000
    if (Math.abs(shift) < 0.001) continue
    const period = RATE / hz(midi), step = RATE / hz(midi + shift)
    const radius = Math.ceil(period * 1.5)
    const window = Float32Array.from({ length: 2 * radius + 1 }, (_, i) =>
      0.5 - 0.5 * Math.cos(Math.PI * i / radius))
    for (const plane of sound) {
      const source = plane.slice(start, stop)
      // Each sample sees fewer than six overlapping grains. Avoid an
      // additional full-length normalization buffer for sustained notes.
      for (let i = 0; i < length; ++i) {
        let sum = 0, norm = 0
        const first = Math.ceil((i - radius) / step), last = Math.floor((i + radius) / step)
        for (let k = first; k <= last; ++k) {
          const dst = k * step
          const weight = window[radius + i - Math.round(dst)]
          const at = i + Math.round(dst / period) * period - dst
          const index = Math.floor(at)
          if (index < 0 || index + 1 >= length) continue
          sum += weight * (source[index] + (source[index + 1] - source[index]) * (at - index))
          norm += weight
        }
        const mix = blend ? Math.min(1, i / blend, (length - i - 1) / blend) : 1
        if (norm > 0.001) plane[start + i] = source[i] + mix * (sum / norm - source[i])
      }
    }
  }
}

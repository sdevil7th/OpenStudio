import { tempoHelp, validTempo } from '../metronome/tempo'
import { atStep, sampleRate, validatePattern, type Note, type Pattern } from '../instruments/pattern'

export interface Transcription { pattern: Pattern; skipped: number }
export interface Detection { pitch: number; start: number; end: number; velocity: number; confidence: number }

export const modelRate = 22050
export const hop = 256, frameTime = hop / modelRate, bins = 88
export const windowFrames = 172, context = 15, keep = windowFrames - 2 * context
export const windowSamples = 43844

// Longer slow-tempo clips use the streaming song path. Keep the existing
// short-analysis allocation ceiling of 19.2 seconds on phones.
export const shortLimit = (tempo: number) => atStep(Math.max(tempo, 50), 64)

export function checkSource(samples: Float32Array[], tempo: number) {
  if (!validTempo(tempo)) throw Error(tempoHelp)
  if (![1, 2].includes(samples.length) || !samples[0]?.length ||
      samples.some(channel => !(channel instanceof Float32Array) || channel.length !== samples[0].length))
    throw Error('Choose a mono or stereo clip.')
  if (samples[0].length > shortLimit(tempo))
    throw Error('Use long analysis for clips over four bars or 19.2 seconds.')
}

// Match PolyPitchDetector.cpp analysis resampling. Never change the source clip.
function resample(samples: Float32Array[]) {
  const mono = new Float32Array(samples[0].length)
  let peak = 0
  for (let i = 0; i < mono.length; i++) {
    mono[i] = samples.length === 1 ? samples[0][i] : (samples[0][i] + samples[1][i]) * 0.5
    peak = Math.max(peak, Math.abs(mono[i]))
  }
  if (!Number.isFinite(peak)) throw Error('Invalid source samples.')
  if (peak === 0) throw Error('The selected clip is silent in mono.')
  const ratio = modelRate / sampleRate
  const result = new Float32Array(Math.ceil(mono.length * ratio))
  for (let i = 0; i < result.length; i++) {
    const position = i / ratio
    const at = Math.floor(position), fraction = Math.fround(position - at)
    result[i] = mono[at] * (1 - fraction) + (mono[at + 1] ?? mono[at]) * fraction
  }
  return result
}

// The native detector accepts sustained regions without an onset, and merges
// short gaps. Keep note and onset predictions separate throughout analysis.
export function detector(duration: number) {
  const result: Detection[] = []
  const gap = Math.floor(0.08 / frameTime)
  const minimum = Math.floor(0.05 / frameTime)
  const sustained = Math.floor(0.2 / frameTime)
  const state = Array.from({length:bins}, () => ({first:-1, last:-1, sum:0, peak:0, active:0, onset:false}))
  let cursor = 0
  function finish(bin: number) {
    const hit = state[bin]
    if (hit.first < 0) return
    const frames = hit.last + 1 - hit.first
    if (frames >= minimum && (hit.onset || frames >= sustained)) {
      if (result.length >= 65536) throw Error('Too many detections. Split this clip into shorter sections.')
      result.push({ pitch: bin + 21, start: hit.first * frameTime, end: Math.min(duration, (hit.last + 1) * frameTime),
        velocity: Math.max(1, Math.min(127, Math.round(hit.peak * 127))), confidence: hit.sum / hit.active })
    }
    hit.first = -1
    hit.sum = hit.peak = hit.active = 0
    hit.onset = false
  }
  return {
    // Consume each owned frame once and keep open notes across window edges.
    append(notes: Float32Array, onsets: Float32Array) {
      if (notes.length !== onsets.length || notes.length % bins) throw Error('Incomplete pitch predictions.')
      for (let i=0; i<notes.length; ++i) {
        if (!Number.isFinite(notes[i]) || !Number.isFinite(onsets[i])) throw Error('Invalid pitch predictions.')
        const bin = i % bins, frame = cursor + Math.floor(i / bins)
        const hit = state[bin]
        if (notes[i] > 0.15) {
          if (hit.first < 0) hit.first = frame
          hit.last = frame
          hit.peak = Math.max(hit.peak,notes[i])
          hit.sum += notes[i]
          hit.active++
        }
        if (hit.first < 0) continue
        hit.onset ||= onsets[i] > 0.3
        if (frame - hit.last > gap) finish(bin)
      }
      cursor += notes.length / bins
    },
    finish() {
      for (let bin=0; bin<bins; ++bin) finish(bin)
      // Match the original short-clip tie break before confidence ranking.
      return result.sort((a,b) => a.pitch-b.pitch || a.start-b.start)
    },
  }
}

// Overlapping hits after grid rounding compete by confidence. Out-of-range
// predictions and overflow are reported rather than reassigned to other keys.
export function quantize(detections: Detection[], frames: number, tempo: number): Transcription {
  const bars = frames <= atStep(tempo, 16) ? 1 : frames <= atStep(tempo, 32) ? 2 : 4
  const steps = bars * 16
  const notes: Note[] = []
  let skipped = 0
  for (const hit of [...detections].sort((a, b) => b.confidence - a.confidence)) {
    const step = Math.min(steps - 1, Math.round(hit.start * tempo / 15))
    const end = Math.min(steps, Math.max(step + 1, Math.round(hit.end * tempo / 15)))
    if (hit.pitch < 24 || hit.pitch > 95 || notes.length + Math.ceil((end - step) / 16) > 128 ||
      notes.some(n => n.pitch === hit.pitch && n.step < end && n.step + n.length > step)) {
      skipped++
      continue
    }
    // A sustained region longer than one bar requires multiple editable notes.
    for (let i = step; i < end; i += 16)
      notes.push({ pitch: hit.pitch, step: i, length: Math.min(16, end - i), velocity: hit.velocity })
  }
  if (!notes.length) throw Error('No playable notes detected. Try a clearer pitched instrument or vocal.')
  return { skipped, pattern: validatePattern({ version: 1, voice: 'keys', tempo, bars, notes }) }
}

export interface Heads {
  input: Float32Array
  notes: Float32Array
  onsets: Float32Array
  infer(): void
}

export function analyze(engine: Heads, samples: Float32Array[], tempo: number, progress: (fraction: number) => void) {
  checkSource(samples, tempo)
  const mono = resample(samples)
  const frames = Math.ceil(mono.length / hop)
  const length = samples[0].length
  const detection = detector(length / sampleRate)
  for (let first = 0; first < frames; first += keep) {
    const offset = (first - context) * hop
    engine.input.fill(0)
    engine.input.set(mono.subarray(Math.max(0, offset), offset + windowSamples), Math.max(0, -offset))
    engine.infer()
    const count = Math.min(keep, frames - first)
    const start = context * bins, end = start + count * bins
    detection.append(engine.notes.subarray(start, end), engine.onsets.subarray(start, end))
    progress((first + count) / frames)
  }
  return quantize(detection.finish(), length, tempo)
}

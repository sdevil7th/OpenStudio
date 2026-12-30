import { checkMeters,meterMap,type MeterMarker } from './meterMap'
import { checkTempoMarkers, QUARTER, tempoMap, type TempoMarker } from './tempoMap'
import { tempoHelp, validTempo } from './tempo'
import { FRAME_LIMIT, RATE } from '../session'
import { defaults, readClick, type BuiltIn, type ClickSettings, type Hit } from './preferences'
import type { ClickPlan } from './clock'

const tau = 2 * Math.PI

function peak(samples: Float32Array, start = 0, to = samples.length) {
  let index = start
  for (let i = start + 1; i < to; ++i) if (Math.abs(samples[i]) > Math.abs(samples[index])) index = i
  return index
}

function normalize(samples: Float32Array, level: number) {
  const scale = level / Math.abs(samples[peak(samples)])
  if (!Number.isFinite(scale) || scale > 10000) throw Error('The click is too short. Choose one clear hit.')
  for (let i = 0; i < samples.length; i++) samples[i] *= scale
  return samples
}

// Mirrors Source/MetronomeSounds.h at Studio's fixed 48 kHz. Mechanical and
// woodblock pitch up on accents. The cowbell strikes harder at the same pitch.
function cowbell(accent: boolean) {
  const hit = new Float32Array(4800)
  const k = 2 * RATE, omega = tau * 864.3256761323507, damp = omega / 4.745780307074436
  const d = k * k + damp * k + omega * omega
  const b = k * k / d, a1 = 2 * (omega * omega - k * k) / d, a2 = (k * k - damp * k + omega * omega) / d
  const pole = 45167.73103402, gain = pole / (k + pole), feedback = (k - pole) / (k + pole)
  let z1 = 0, z2 = 0, prevHigh = 0, prevLow = 0
  function square(hz: number, t: number) {
    let v = 0
    for (let h = 1; hz * h < 20000; h += 2) v += Math.sin(tau * hz * t * h) / h
    return v * 4 / Math.PI
  }
  for (let i = 0; i < hit.length; i++) {
    const t = i / RATE
    const env = (1 - Math.exp(-t / .00015)) * (.7 * Math.exp(-t / .007) + .3 * Math.exp(-t / .045))
    const input = b * (square(540, t) + square(800, t)) * env
    const high = input + z1
    z1 = -2 * input - a1 * high + z2
    z2 = input - a2 * high
    prevLow = gain * (high + prevHigh) + feedback * prevLow
    prevHigh = high
    hit[i] = prevLow
  }
  const shift = peak(hit) - 48
  return normalize(hit.map((_,i) => (hit[i + shift] ?? 0) * Math.min(1, i / 7.2, (hit.length - 1 - i) / 240)), accent ? .8 : .64)
}

const stock = new Map<string,Float32Array>()
function synth(name: BuiltIn, accent: boolean) {
  if (name === 'builtin:cowbell') return cowbell(accent)
  const hit = new Float32Array(name ? 3840 : 2400)
  const ratio = accent ? 1.3 : 1
  for (let i = 0; i < hit.length; i++) {
    const t = i / RATE, phase = tau * t * ratio
    const wave = name === 'builtin:woodblock'
      ? (Math.sin(720 * phase) + .45 * Math.sin(1830 * phase)) * Math.exp(-100 * t)
      : name === 'builtin:mechanical'
        ? (Math.sin(2300 * phase) + .6 * Math.sin(3511 * phase)) * Math.exp(-450 * t)
        : Math.sin((accent ? 1500 : 800) * tau * t) * Math.exp(-50 * t)
    hit[i] = wave * Math.min(1, (hit.length - 1 - i) / (name ? 240 : 48))
  }
  return name ? normalize(hit, .8) : hit
}

function sound(selection: Hit, accent: boolean) {
  if (typeof selection === 'string') {
    const key = selection + (accent ? ':accent' : ':regular')
    if (!stock.has(key)) stock.set(key, synth(selection, accent))
    return stock.get(key)!
  }
  const bytes = atob(selection.pcm), out = new Float32Array(bytes.length / 2)
  for (let i = 0; i < out.length; i++) {
    const bits = bytes.charCodeAt(2 * i) | bytes.charCodeAt(2 * i + 1) << 8
    out[i] = (bits << 16 >> 16) / 32768
  }
  return out
}


export function prepareClick(tempo = 120, settings: ClickSettings = defaults, markers?:TempoMarker[], meters?:MeterMarker[]): ClickPlan {
  readClick(settings)
  if (!validTempo(tempo)) throw Error(tempoHelp)
  if (markers) checkTempoMarkers(markers,FRAME_LIMIT)
  if (meters) checkMeters(meters,FRAME_LIMIT)
  const map=markers?.length || meters?.length ? tempoMap(tempo,markers) : undefined
  return {
    ...(map && {changes:{map,interval:4*QUARTER/settings.denominator,
      ...(meters?.length && {meters:meterMap(map,settings,meters)})}}),
    beatsPerFourMinutes: tempo * settings.denominator, accents: settings.accents, volume: settings.volume,
    regular: sound(settings.regular, false), accent: sound(settings.accent, true),
  }
}

// Select the strongest channel to avoid cancellation in out-of-phase stereo.
// Use the same attack, second-hit, peak and fade landmarks as desktop.
export function prepareSample(channels: Float32Array[]): Hit {
  let best = -1
  let mono = new Float32Array(0)
  for (const channel of channels) {
    const n = Math.min(channel.length, RATE * 2)
    if (n < 8) throw Error('Choose a longer single hit.')
    let sum = 0, clipped = 0
    for (let i = 0; i < n; i++) {
      const s = channel[i]
      if (!Number.isFinite(s) || Math.abs(s) > 4) throw Error('Invalid sample levels.')
      clipped = Math.abs(s) >= .999 ? clipped + 1 : 0
      if (clipped > 24) throw Error('This click appears clipped. Choose a cleaner sample.')
      sum += s
    }
    let energy = 0
    const mean = sum / n
    for (let i = 0; i < n; i++) energy += (channel[i] - mean) ** 2
    if (energy > best) {
      mono = channel.slice(0, n)
      for (let i = 0; i < n; i++) mono[i] -= mean
      best = energy
    }
  }
  const max = Math.abs(mono[peak(mono)])
  if (!(max >= .001)) throw Error('The click is silent or too quiet.')
  const onset = mono.findIndex(v => Math.abs(v) >= max * .08)
  const strike = peak(mono, onset, Math.min(mono.length, onset + 1440))
  const level = Math.abs(mono[strike])
  if (strike - onset > 960 || level < max * .65) throw Error('Choose a hit with a clear, sharp attack.')
  let quiet = 0, gap = false
  for (let i = strike + 1; i < mono.length; i++) {
    const v = Math.abs(mono[i])
    if (v < level * .08) { if (++quiet >= 576) gap = true }
    else if (gap && v > level * .35) throw Error('Multiple hits detected. Trim the sample to one click.')
    else quiet = 0
  }
  const start = strike - 48
  const n = Math.min(4800, mono.length - start)
  const samples = new Float32Array(n)
  for (let i = 0; i < n; i++)
    samples[i] = (mono[start + i] ?? 0) * Math.min(1, i / 5, (n - i - 1) / Math.min(240, n / 2))
  normalize(samples, .8)
  let bytes = ''
  for (const value of samples) {
    const v = Math.round(value * 32768)
    bytes += String.fromCharCode(v & 255, v >> 8 & 255)
  }
  return { pcm: btoa(bytes) }
}

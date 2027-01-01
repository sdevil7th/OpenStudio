import { METRONOME_SOUND_OPTIONS } from '../../src/utils/metronomeSounds'

export type BuiltIn = typeof METRONOME_SOUND_OPTIONS[number]['value']
// Signed little-endian mono PCM16 encoded in base64. Keep up to 100 ms of the
// prepared hit in the project, never a filesystem path or the original sample.
export type Hit = BuiltIn | { pcm: string }
export interface ClickSettings {
  numerator: number
  denominator: number
  accents: boolean[]
  volume: number
  regular: Hit
  accent: Hit
  print?: { track: string; asset: string; frames: number }
}

export const defaults: ClickSettings = {
  numerator: 4, denominator: 4, volume: .5, accents: [true, false, false, false], regular: '', accent: '',
}

export function setMeter(settings: ClickSettings, numerator: number, denominator: number): ClickSettings {
  return { ...settings, numerator, denominator, accents: Array.from({ length: numerator },
    (_, i) => i === 0 || !!settings.accents[i]) }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('Invalid metronome settings.')
}

function validHit(hit: unknown) {
  if (typeof hit === 'string') return METRONOME_SOUND_OPTIONS.some(o => o.value === hit)
  if (!hit || typeof hit !== 'object' || Array.isArray(hit) || Object.keys(hit).length !== 1 ||
    !('pcm' in hit) || typeof hit.pcm !== 'string' || hit.pcm.length > 12800) return false
  try {
    const raw = atob(hit.pcm)
    return raw.length >= 16 && raw.length % 2 === 0 && btoa(raw) === hit.pcm
  } catch { return false }
}

export function readClick(value: unknown): ClickSettings {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => ['numerator','denominator','accents','volume','regular','accent','print'].includes(key)))
  const m = value as ClickSettings
  check(Number.isInteger(m.numerator) && m.numerator >= 1 && m.numerator <= 32 &&
    [1,2,4,8,16,32].includes(m.denominator) && Number.isFinite(m.volume) && m.volume >= 0 && m.volume <= 1 &&
    Array.isArray(m.accents) && m.accents.length === m.numerator && m.accents[0] === true &&
    Array.from(m.accents).every(v => typeof v === 'boolean') && validHit(m.regular) && validHit(m.accent))
  if ('print' in m) {
    const p = m.print
    check(p && !Array.isArray(p) && Object.keys(p).length === 3 && Number.isSafeInteger(p.frames) && p.frames > 0 &&
      p.frames <= 48000 * 1800 && [p.track,p.asset].every(k => typeof k === 'string' && /^[a-z0-9_-]{1,128}$/i.test(k)))
  }
  return m
}

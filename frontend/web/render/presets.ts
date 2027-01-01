import { checkFormat, type OutputFormat } from './plan'

export const presetKey = 'openstudio.portable.wav-presets.v1'
export type Preset = OutputFormat & { name: string }
export interface Presets { raw: string | null; entries: Preset[] }
type Device = Pick<Storage, 'getItem' | 'setItem'>

function checkName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value))
    throw Error('Use 1–80 characters for the preset name.')
  return value.trim()
}

export function readPresets(device: Device): Presets {
  const raw = device.getItem(presetKey)
  if (raw === null) return { raw, entries: [] }
  try {
    if (raw.length > 32768) throw Error()
    const data = JSON.parse(raw)
    if (data?.version !== 1 || !Array.isArray(data.presets) || data.presets.length > 64 ||
        Object.keys(data).length !== 2) throw Error()
    const names = new Set<string>()
    const entries: Preset[] = data.presets.map((entry: Preset) => {
      const name = checkName(entry?.name)
      const key = name.toLowerCase()
      if (names.has(key) || Object.keys(entry).some(k =>
        !['name', 'codec', 'rate', 'channels', 'depth', 'normalizeDb', 'dither'].includes(k))) throw Error()
      names.add(key)
      return { name, ...checkFormat(entry) }
    })
    return { raw, entries }
  } catch {
    throw Error('Saved output presets are unreadable. The library was left untouched.')
  }
}

export function changePreset(device: Device, expected: Presets, operation: 'save' | 'replace' | 'delete',
  label: string, output: OutputFormat) {
  const name = checkName(label)
  const current = readPresets(device)
  if (expected.raw !== current.raw) throw Error('Presets changed elsewhere. Reload the list and try again.')
  const list = current.entries
  const index = list.findIndex(p => p.name.toLowerCase() === name.toLowerCase())
  if (operation === 'save') {
    if (index >= 0) throw Error('This preset name is already in use.')
    if (list.length >= 64) throw Error('Remove a preset before adding another. The limit is 64.')
    list.push({ name, ...checkFormat(output) })
  } else {
    if (index < 0) throw Error('Choose an existing preset.')
    if (operation === 'delete') list.splice(index, 1)
    else list[index] = { name, ...checkFormat(output) }
  }
  const raw = JSON.stringify({ version: 1, presets: list })
  const next = readPresets({ getItem: () => raw, setItem: () => {} })
  device.setItem(presetKey, raw)
  return next
}

import { readPreset, type Preset } from './preset'

export const rackKey = 'openstudio.portable.fx-racks.v1'
interface Entry { name: string; preset: Preset }
export interface Racks { entries: Entry[]; version: 1; raw: string | null }
type Device = Pick<Storage, 'getItem' | 'setItem'>

function cleanName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value))
    throw Error('Use 1–80 characters for the rack name.')
  return value.trim()
}

// Device preferences, never part of the session. The same strict preset reader
// protects the device library, imported JSON and the processing recipe in ZIPs.
function decode(raw: string | null): Racks {
  if (raw === null) return { entries: [], version: 1, raw }
  try {
    if (raw.length > 131072) throw Error()
    const data = JSON.parse(raw)
    if (data?.version !== 1 || Object.keys(data).length !== 2 || !Array.isArray(data.entries) ||
        data.entries.length > 64) throw Error()
    const names = new Set<string>()
    const entries = data.entries.map((entry: Entry) => {
      const name = cleanName(entry.name)
      if (Object.keys(entry).length !== 2 || names.has(name.toLowerCase())) throw Error()
      names.add(name.toLowerCase())
      return { name, preset: readPreset(entry.preset) }
    })
    return { entries, version: 1, raw }
  } catch {
    throw Error('Unable to read saved racks. Your device library is unchanged.')
  }
}

export function readRacks(storage: Device) {
  return decode(storage.getItem(rackKey))
}

export function editRacks(storage: Device, expected: Racks, action: 'add' | 'replace' | 'delete',
  label: string, preset: Preset): Racks {
  const name = cleanName(label)
  const current = readRacks(storage)
  if (current.raw !== expected.raw) throw Error('Saved racks changed. Reload them to continue.')
  const { entries } = current
  const index = entries.findIndex(item => item.name.toLowerCase() === name.toLowerCase())
  if (action === 'add') {
    if (index >= 0) throw Error('This rack name already exists.')
    if (entries.length === 64) throw Error('Remove an existing rack first. The limit is 64.')
    entries.push({ name, preset: readPreset(preset) })
  } else {
    if (index < 0) throw Error('Choose an existing rack.')
    if (action === 'delete') entries.splice(index, 1)
    else entries[index] = { name, preset: readPreset(preset) }
  }
  const raw = JSON.stringify({ version: 1, entries })
  const result = decode(raw)
  storage.setItem(rackKey, raw)
  return result
}

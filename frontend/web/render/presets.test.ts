import { it, expect } from 'vitest'
import { changePreset, presetKey, readPresets } from './presets'
import { defaults, type RenderOptions } from './plan'

function mock() {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}

it('persists only validated output fields and guards named replace and delete against stale writes', () => {
  const device = mock()
  const first = readPresets(device)
  const options: RenderOptions = { ...defaults, source: 'matrix', normalizeDb: -6,
    cells: [{ track: 'private', region: 'first' }], selected: ['hidden'] }
  const saved = changePreset(device, first, 'save', '  Delivery  ', options)
  expect(saved.entries).toEqual([{ name: 'Delivery', channels: 2, depth: 16, normalizeDb: -6, dither: false }])
  expect(saved.raw).not.toContain('private')
  expect(saved.raw).not.toContain('hidden')
  expect(() => changePreset(device, saved, 'save', 'delivery', defaults)).toThrow('already')
  expect(() => changePreset(device, saved, 'save', 'x\ny', defaults)).toThrow('characters')
  const changed = changePreset(device, saved, 'replace', 'Delivery', { ...defaults, depth: 24, dither: true })
  expect(() => changePreset(device, saved, 'delete', 'Delivery', defaults)).toThrow('elsewhere')
  expect(readPresets(device).entries[0].depth).toBe(24)
  expect(changePreset(device, changed, 'delete', 'Delivery', defaults).entries).toEqual([])
})

it('leaves malformed or future libraries untouched, including data with unrecognized private fields', () => {
  const device = mock()
  const empty = readPresets(device)
  const preset = { name: 'Print', channels: 1, depth: 24, dither: true }
  for (const presets of [[{ ...preset, selected: ['track'] }], [preset, preset],
    [{ ...preset, depth: 32 }], [{ ...preset, normalizeDb: null }], [null], ['invalid']]) {
    const raw = JSON.stringify({ version: 1, presets })
    device.setItem(presetKey, raw)
    expect(() => changePreset(device, empty, 'save', 'Other', defaults)).toThrow('unreadable')
    expect(device.getItem(presetKey)).toBe(raw)
  }
  for (const raw of ['{', 'a'.repeat(32769), '{"version":2,"presets":[]}']) {
    device.setItem(presetKey, raw)
    expect(() => readPresets(device)).toThrow('unreadable')
    expect(device.getItem(presetKey)).toBe(raw)
  }
})

it('honors the device limit, denied storage and unsupported output combinations', () => {
  const device = mock()
  let current = readPresets(device)
  expect(() => changePreset(device, current, 'save', 'x', { ...defaults, depth: 32, dither: true })).toThrow()
  expect(() => changePreset({ ...device, setItem: () => { throw Error('Quota') } }, current, 'save', 'x', defaults)).toThrow('Quota')
  for (let i = 0; i < 64; i++) current = changePreset(device, current, 'save', String(i), defaults)
  expect(() => changePreset(device, current, 'save', 'x', defaults)).toThrow('64')
  expect(readPresets(device).entries).toHaveLength(64)
})

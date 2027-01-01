import { describe, expect, it, vi } from 'vitest'
import { desktopHost } from './desktopHost'

function bridge(native = true) {
  return {
    hasNativeBackend: () => native,
    loadProjectFromFile: vi.fn(async () => '{}'),
    saveProjectToFile: vi.fn(async () => true),
    setTransportPlaying: vi.fn(async () => true),
    startPreparedRecording: vi.fn(async () => true),
    getWaveformPeaks: vi.fn(async () => []),
    renderProject: vi.fn(async () => true),
  }
}

describe('desktop platform boundary', () => {
  it('never falls through to a simulated success when the backend is absent', () => {
    const b = bridge(false)
    const host = desktopHost(b, () => b)
    expect(Object.values(host.capabilities()).every(value => !value)).toBe(true)
    expect(() => host.save('a.osproj', '{}')).toThrow('save')
    expect(() => host.playback(true)).toThrow('playback')
    expect(() => host.capture()).toThrow('capture')
    expect(b.saveProjectToFile).not.toHaveBeenCalled()
  })
  it('checks each handler again and preserves native errors and source windows', async () => {
    const b = bridge()
    let live = true
    const host = desktopHost(b, () => live ? {
      ...b, setTransportStateWithToken: async () => true,
    } : undefined)
    expect(Object.values(host.capabilities()).every(Boolean)).toBe(true)
    await host.peaks('a.wav', 128, 130, 4, 100, 410)
    expect(b.getWaveformPeaks).toHaveBeenCalledWith('a.wav', 128, 130, 4, 100, 410, true)
    await host.capture()
    expect(b.startPreparedRecording).toHaveBeenCalledTimes(1)
    b.saveProjectToFile.mockResolvedValueOnce(false)
    expect(await host.save('a.osproj', '{}')).toBe(false)
    live = false
    expect(() => host.open('a.osproj')).toThrow('open')
    expect(() => host.peaks('a.wav', 1, 0, 1, 0, 1)).toThrow('peaks')
  })
})

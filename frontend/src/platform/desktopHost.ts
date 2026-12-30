import type { nativeBridge } from '../services/NativeBridge'
import { requireCapability, type Capabilities } from './capabilities'

type Bridge = Pick<typeof nativeBridge, 'hasNativeBackend' | 'loadProjectFromFile' | 'saveProjectToFile'
  | 'setTransportPlaying' | 'startPreparedRecording' | 'getWaveformPeaks' | 'renderProject'>
type Backend = NonNullable<Window['__JUCE__']>['backend']

// Keep the existing JUCE control plane and writer. A frontend-only mock or a
// partially upgraded binary must never establish a successful platform operation.
export function desktopHost(bridge: Bridge, backend: () => Backend | undefined) {
  const capabilities = (): Capabilities => {
    const b = bridge.hasNativeBackend() ? backend() : undefined
    return {
      open: !!(b?.loadProjectFromFile || (b?.beginProjectFileRead && b.readProjectFileChunk && b.releaseProjectFileRead)),
      save: !!b?.saveProjectToFile,
      playback: !!b?.setTransportPlaying,
      capture: !!b?.setTransportStateWithToken,
      peaks: !!(b?.getWaveformPeaksPacked || b?.getWaveformPeaks),
      render: !!b?.renderProject,
    }
  }
  return {
    capabilities,
    open(path: string) {
      requireCapability(capabilities(), 'open')
      return bridge.loadProjectFromFile(path)
    },
    save(...params: Parameters<Bridge['saveProjectToFile']>) {
      requireCapability(capabilities(), 'save')
      return bridge.saveProjectToFile(...params)
    },
    playback(playing: boolean) {
      requireCapability(capabilities(), 'playback')
      return bridge.setTransportPlaying(playing)
    },
    // Called only after the existing recorder has prepared its writer.
    capture() {
      requireCapability(capabilities(), 'capture')
      return bridge.startPreparedRecording()
    },
    peaks(path: string, stride: number, start: number, count: number, sourceStart: number, sourceEnd: number) {
      requireCapability(capabilities(), 'peaks')
      return bridge.getWaveformPeaks(path, stride, start, count, sourceStart, sourceEnd, true)
    },
    render(options: Parameters<Bridge['renderProject']>[0]) {
      requireCapability(capabilities(), 'render')
      if (options.format.toLowerCase() !== 'wav') throw Error('Only WAV is available through this adapter.')
      return bridge.renderProject(options)
    },
  }
}

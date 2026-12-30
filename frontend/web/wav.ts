import { RATE, type Sound } from './session'

export function wav(sound: Sound): ArrayBuffer {
  const channels = sound.length, count = sound[0].length
  const bytes = count * channels * 2
  const data = new ArrayBuffer(44 + bytes), view = new DataView(data)
  function tag(at: number, text: string) {
    for (let i = 0; i < text.length; ++i) view.setUint8(at + i, text.charCodeAt(i))
  }
  tag(0, 'RIFF')
  view.setUint32(4, 36 + bytes, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, bytes, true)
  let at = 44
  for (let i = 0; i < count; ++i) for (let ch = 0; ch < channels; ++ch) {
    const v = Math.max(-1, Math.min(1, sound[ch][i]))
    view.setInt16(at, Math.round(v * (v < 0 ? 32768 : 32767)), true)
    at += 2
  }
  return data
}

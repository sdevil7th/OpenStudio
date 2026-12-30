import { RATE } from '../session'

// Shared with project backups and desktop returns. ZIP entries are stored,
// never deflated. Their callers supply bounded, validated relative paths.
const encode = new TextEncoder()
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0)
  return i
})

export function crc32(bytes: Uint8Array, previous = 0) {
  let crc = previous ^ 0xffffffff
  for (let index = 0; index < bytes.length; index++) crc = table[(crc ^ bytes[index]) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function header(name: string, size: number, crc: number, centralOffset?: number) {
  const path = encode.encode(name), central = centralOffset !== undefined
  const length = central ? 46 : 30
  const bytes = new Uint8Array(length + path.length), view = new DataView(bytes.buffer)
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true)
  if (central) {
    view.setUint16(4, 20, true)
    view.setUint32(42, centralOffset, true)
  }
  const base = central ? 6 : 4
  view.setUint16(base, 20, true)
  view.setUint16(base + 8, 33, true) // 1980-01-01
  view.setUint32(base + 10, crc, true)
  view.setUint32(base + 14, size, true)
  view.setUint32(base + 18, size, true)
  view.setUint16(base + 22, path.length, true)
  bytes.set(path, length)
  return bytes
}

export function directoryEnd(count: number, size: number, offset: number) {
  const bytes = new Uint8Array(22), view = new DataView(bytes.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, size, true)
  view.setUint32(16, offset, true)
  return bytes
}

export function storedZip() {
  const entries: BlobPart[] = [], directory: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  function append(name: string, payload: Blob, crc: number) {
    const local = header(name, payload.size, crc)
    directory.push(header(name, payload.size, crc, offset))
    entries.push(local, payload)
    offset += local.length + payload.size
  }
  function finish() {
    const size = directory.reduce((n, part) => n + part.length, 0)
    return new Blob([...entries, ...directory, directoryEnd(directory.length, size, offset)], { type: 'application/zip' })
  }
  return { append, finish }
}

// The canonical project file always uses 32-bit WAVEFORMATEX and a fact chunk.
// PCM needs a shorter fmt chunk. A final odd-sized payload is padded in RIFF
// without counting that byte as a frame or as part of the data chunk.
export const WAV_HEADER = 58
export type Depth = 16 | 24 | 32

export function waveHeader(channels: number, frames: number, depth: Depth = 32, rate:number = RATE) {
  if ((channels !== 1 && channels !== 2) || !Number.isSafeInteger(frames) || frames < 1)
    throw Error('Invalid mono or stereo audio source.')
  const size = depth === 32 ? WAV_HEADER : 44
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer)
  const stride = channels * depth / 8, payload = frames * stride
  if (payload + size - 8 + (payload & 1) > 0xffffffff) throw Error('WAV file too large.')
  bytes.set(encode.encode('RIFF'))
  view.setUint32(4, payload + size - 8 + (payload & 1), true)
  bytes.set(encode.encode('WAVEfmt '), 8)
  view.setUint32(16, depth === 32 ? 18 : 16, true)
  view.setUint16(20, depth === 32 ? 3 : 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * stride, true)
  view.setUint16(32, stride, true)
  view.setUint16(34, depth, true)
  if (depth === 32) {
    bytes.set(encode.encode('fact'), 38)
    view.setUint32(42, 4, true)
    view.setUint32(46, frames, true)
  }
  bytes.set(encode.encode('data'), size - 8)
  view.setUint32(size - 4, payload, true)
  return bytes
}

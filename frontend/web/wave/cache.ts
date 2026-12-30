import { framesOf, readFrames, type Source } from '../session'

const TILE = 262144
const BASE = 64
type Level = { stride: number; pairs: Float32Array }
export interface Window { offset: number; end: number; first: number; stride: number; count: number }
export interface Query extends Window { id: number; source: Source }

// Channels share one display lane. Preserve both extrema even for out-of-phase stereo.
function scan(dest: Float32Array, bin: number, source: Float32Array[], first: number, end: number) {
  let low = dest[2 * bin], high = dest[2 * bin + 1]
  for (const plane of source) for (let i = first; i < end; ++i) {
    low = Math.min(low, plane[i])
    high = Math.max(high, plane[i])
  }
  dest[2 * bin] = low
  dest[2 * bin + 1] = high
}

function pyramid(raw: Float32Array[]) {
  const count = Math.ceil(raw[0].length / BASE)
  const base = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) scan(base, i, raw, i * BASE, Math.min((i+1)*BASE, raw[0].length))
  const levels: Level[] = [{ stride: BASE, pairs: base }]
  for (let stride = BASE * 4; stride <= TILE; stride *= 4) {
    const prev = levels[levels.length - 1].pairs
    const pairs = new Float32Array(Math.ceil(prev.length / 8) * 2)
    for (let i = 0; i < prev.length; i += 2) {
      const j = (i >> 3) * 2
      pairs[j] = Math.min(pairs[j], prev[i])
      pairs[j+1] = Math.max(pairs[j+1], prev[i+1])
    }
    levels.push({ stride, pairs })
  }
  return levels
}

// One worker owns a bounded LRU of source-aligned tiles. Cache keys contain no
// media handles. A new source object gets a new ID, including after project import.
export class PeakTiles {
  private tiles = new Map<string, Level[]>()
  private size = 0
  constructor(private readonly limit = 24 * 1024 * 1024) {}
  get bytes() { return this.size }
  private remember(key: string, levels: Level[]) {
    this.tiles.set(key, levels)
    for (const l of levels) this.size += l.pairs.byteLength
    while (this.size > this.limit || this.tiles.size > 1024) {
      const first = this.tiles.keys().next().value!
      for (const l of this.tiles.get(first)!) this.size -= l.pairs.byteLength
      this.tiles.delete(first)
    }
  }
  async query(q: Query, cancelled: () => boolean = () => false) {
    const { id, source, first, stride, count, offset, end } = q
    if (![id, first, stride, count, offset, end].every(Number.isSafeInteger) ||
        offset < 0 || end > framesOf(source) || end <= offset || count < 1 || count > 4096 ||
        stride < 1 || stride > 2 ** 22 || (stride & (stride - 1)) || first < 0 || first % stride)
      throw Error('Invalid waveform range.')
    const result = new Float32Array(count * 2)
    const lo = Math.max(first, offset), hi = Math.min(end, first + stride * count)
    for (let tile = Math.floor(lo / TILE) * TILE; tile < hi; tile += TILE) {
      if (cancelled()) return null
      const a = Math.max(lo, tile), b = Math.min(hi, tile + TILE)
      const key = id + '/' + tile
      let levels = this.tiles.get(key)
      let raw: Float32Array[] | undefined
      let origin = tile
      if (stride < BASE || b - a < BASE) {
        origin = a
        raw = await readFrames(source, a, b - a)
      } else if (!levels) {
        raw = await readFrames(source, tile, Math.min(TILE, framesOf(source) - tile))
        if (cancelled()) return null
        levels = pyramid(raw)
        this.remember(key, levels)
      } else {
        this.tiles.delete(key)
        this.tiles.set(key, levels)
      }
      const level = stride >= BASE && levels ? levels[Math.min(levels.length - 1, Math.floor(Math.log2(stride / BASE) / 2))] : undefined
      for (let at = a; at < b;) {
        const bin = Math.floor((at - first) / stride)
        const stop = Math.min(b, first + (bin + 1) * stride)
        if (level && !(at % level.stride) && !(stop % level.stride)) {
          for (let i = at; i < stop; i += level.stride) {
            const j = 2 * (i - tile) / level.stride
            result[2*bin] = Math.min(result[2*bin], level.pairs[j])
            result[2*bin+1] = Math.max(result[2*bin+1], level.pairs[j+1])
          }
        } else if (raw) scan(result, bin, raw, at - origin, stop - origin)
        else scan(result, bin, await readFrames(source, at, stop - at), 0, stop - at)
        at = stop
      }
    }
    return result
  }
}

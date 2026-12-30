import { PeakTiles, type Query } from './cache'

const cache = new PeakTiles()
let active = 0
self.onmessage = async ({ data }: MessageEvent<{ key: number; query?: Query }>) => {
  const { key, query } = data
  if (!query) { if (active === key) active = 0; return }
  active = key
  try {
    const pairs = await cache.query(query, () => active !== key)
    if (pairs) { self.postMessage({ key, pairs }, { transfer: [pairs.buffer] }); return }
  } catch { /* Never draw stale peaks after a read failure. */ }
  self.postMessage({ key })
}

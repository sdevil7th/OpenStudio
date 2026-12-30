import { expect, it, vi } from 'vitest'
import { diskCopy, type Clip } from '../session'
import { PeakTiles } from './cache'
import { plan } from './display'

const limit = 262144
const edge: Clip = { name:'a', asset:'a', id:'a', start:300, offset:3, length:limit + 3 }
it('honors trim endpoints, multiple channels and tile edges at every resolution', async () => {
  const a = new Float32Array(limit+20), b = a.slice()
  a[2] = 1
  b[3] = -.25
  b[limit-1] = .625
  a[limit+5] = -.75
  a[limit+6] = 1
  const source = diskCopy([a,b]), cache = new PeakTiles(65536)
  for (const stride of [4096, 512, 128, 1048576]) {
    const count = Math.ceil((limit+6) / stride)
    const pairs = await cache.query({ id:1, source, stride, first:0, count, end:limit + 6, offset:3 })
    expect(Math.max(...pairs!)).toBe(.625)
    expect(Math.min(...pairs!)).toBe(-.75)
    expect(cache.bytes).toBeLessThanOrEqual(65536)
  }
  expect(await cache.query({id:1, source, stride:16, first:0, count:1, end:16, offset:3}))
    .toEqual(Float32Array.of(-.25,0))
  expect(await cache.query({id:1,source,stride:16,first:0,count:1,end:16,offset:3}, () => true)).toBeNull()
})

it('serves aligned zoom changes from the peak pyramid without rereading the source', async () => {
  const source = diskCopy([new Float32Array(limit)])
  const read = vi.spyOn(source.planes[0], 'slice')
  const cache = new PeakTiles()
  for (const stride of [64, 512, 1024, 16384]) {
    await cache.query({ id:2,source,stride,first:0,count:limit/stride,offset:0,end:limit })
  }
  expect(read).toHaveBeenCalledTimes(1)
  const two = diskCopy([new Float32Array(limit).fill(.25)])
  const wave = await cache.query({id:3,source:two,stride:1024,first:0,count:1,offset:0,end:limit})
  expect(wave![1]).toBe(.25)
})

it('bounds waveforms for a long zoomed track and avoids offscreen clips', () => {
  expect(plan(edge, 1, 100, 200)).toBeUndefined()
  for (const scale of [.04, 1, 64, 640]) {
    const p = plan({ ...edge, length: 48000 * 1800 }, scale, 0, 16000)!
    expect(p.count).toBeLessThanOrEqual(4096)
    expect(p.first % p.stride).toBe(0)
    expect(p.x).toBeLessThanOrEqual(0)
  }
})

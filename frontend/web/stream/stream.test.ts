import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { addTake, blank, diskCopy, edit, end, RATE, type Media } from '../session'
import { mixdown } from '../mix'
import { wav } from '../wav'
import { PageMixer, renderWav } from './render'
import { MAX_PAGES, PAGE_FRAMES, PageReader, type Page } from './reader'
import { rangeSeconds } from './range'
import { openTransport, exportMix } from './host'

const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm', import.meta.url)))
it('keeps every 48 kHz frame after a round trip through short seconds fields', () => {
  expect(rangeSeconds(322688)).toBe('6.72267')
  for (let i=0; i < RATE; i++) {
    const frame = 1799*RATE + i
    if (Math.round(Number(rangeSeconds(frame))*RATE) !== frame) throw Error('Frame lost at ' + frame)
  }
})

function fixture() {
  const frames = PAGE_FRAMES * 3 + 800
  const source = [
    Float32Array.from({ length: frames }, (_,i) => ((i % 257) - 127) / 256),
    Float32Array.from({ length: frames }, (_,i) => ((i % 251) - 101) / 256),
  ]
  const other = [Float32Array.from({ length: 917 }, (_,i) => (i % 71) / 128)]
  const muted = [new Float32Array(4096).fill(1)]
  let doc = addTake(blank(), 'stereo', 'Bed', 0, frames)
  const id = doc.tracks[0].clips[0].id
  doc = edit(edit(doc, id, 'trim-start', 233), id, 'move', 77)
  doc = edit(doc, id, 'split', PAGE_FRAMES + 19)
  doc = addTake(doc, 'other', 'Mono', PAGE_FRAMES - 500, 917)
  doc = addTake(doc, 'muted', 'Muted', 120, 4096)
  doc.master = .7
  doc.tracks[0].pan = .625
  doc.tracks[0].volume = .8
  doc.tracks[0].automation = [{ frame: 100, gain: .1 }, { frame: 18888, gain: 1 }, { frame: frames, gain: .4 }]
  doc.tracks[1].pan = -.33
  doc.tracks[2].muted = true
  const memory: Media = new Map([['stereo', source], ['other', other], ['muted', muted]])
  const media: Media = new Map(memory)
  media.set('stereo', diskCopy(source))
  return { doc, media, memory }
}

it('matches the resident WASM path across splits, automation ramps, nonzero source offsets and mid-page seeks', async () => {
  const { doc, media, memory } = fixture()
  const mixer = new PageMixer(wasm, { doc, media })
  const expected = mixdown(wasm, doc, memory)
  for (const cursor of [0, 203, PAGE_FRAMES + 16, PAGE_FRAMES * 3, end(doc) - 1, 12]) {
    const page = await mixer.page(cursor, end(doc))
    expect(page.start).toBe(cursor)
    expect(page.final).toBe(cursor + PAGE_FRAMES >= end(doc))
    expect(page.left).toEqual(expected[0].slice(cursor, cursor + PAGE_FRAMES))
    expect(page.right).toEqual(expected[1].slice(cursor, cursor + PAGE_FRAMES))
  }
  expect(() => mixdown(wasm, doc, media)).toThrow('streaming')
})

it('exports complete WAV bytes, holds silence after muted tails, reports ordered progress', async () => {
  const { doc, media, memory } = fixture()
  doc.tracks[2].clips[0].start = end(doc) + PAGE_FRAMES
  const progress: number[] = []
  const result = await renderWav(wasm, { doc, media }, v => progress.push(v))
  expect(result.type).toBe('audio/wav')
  expect(Buffer.from(await result.arrayBuffer()).equals(Buffer.from(wav(mixdown(wasm, doc, memory))))).toBe(true)
  expect(progress.at(-1)).toBe(1)
  expect(progress.every((v,i) => i === 0 || v > progress[i - 1])).toBe(true)
})

function page(start: number, final = false): Page {
  return { type: 'mix-page', start, left: Float32Array.of(start, start + 1, start + 2),
    right: Float32Array.of(-1, -2, -3), final }
}

it('bounds queued audio and rejects gaps, stale pages, duplicate audio and overrun', () => {
  const postMessage = vi.fn()
  const reader = new PageReader([page(1)], { postMessage })
  expect(reader.push(page(1))).toBe(false)
  expect(reader.push(page(5))).toBe(false)
  for (let i = 1; i < MAX_PAGES; i++) expect(reader.push(page(1 + i * 3))).toBe(true)
  expect(reader.push(page(1 + MAX_PAGES * 3))).toBe(false)
  const left = new Float32Array(5), right = new Float32Array(5)
  expect(reader.render(1, left, right, 5)).toBe(true)
  expect(left).toEqual(Float32Array.of(1, 2, 3, 4, 5))
  expect(right).toEqual(Float32Array.of(-1, -2, -3, -1, -2))
  expect(postMessage.mock.calls).toEqual([['page-consumed']])
  expect(reader.push(page(1 + MAX_PAGES * 3, true))).toBe(true)
  expect(reader.push(page(4 + MAX_PAGES * 3, true))).toBe(false)
  expect(reader.render(7, left, right, 5)).toBe(false)
  expect(left).toEqual(new Float32Array(5))
})

it('declares an underrun before consuming any part of a quantum and releases no credit for failed reads', () => {
  const postMessage = vi.fn()
  const reader = new PageReader([page(0)], { postMessage })
  const l = new Float32Array(8).fill(1), r = new Float32Array(8).fill(2)
  expect(reader.render(0,l,r,4)).toBe(false)
  expect(postMessage).not.toHaveBeenCalled()
  expect(l).toEqual(new Float32Array(8))
  expect(r).toEqual(l)
  expect(reader.push(page(3, true))).toBe(true)
  expect(reader.render(0,l,r,8)).toBe(true)
  expect(l).toEqual(Float32Array.of(0,1,2,3,4,5,0,0))
  expect(r).toEqual(Float32Array.of(-1,-2,-3,-1,-2,-3,0,0))
  expect(reader.render(8,l,r,8)).toBe(true)
  expect(l).toEqual(new Float32Array(8))
  expect(r).toEqual(l)
})

it('receives pure silence when recording past the final backing clip, without worker startup', async () => {
  const { doc, media } = fixture()
  const feed = await openTransport({ doc, media }, wasm, end(doc), end(doc) + 2048)
  expect(feed.pages).toEqual([])
  const reader = new PageReader(feed.pages, { postMessage: vi.fn() })
  const left = new Float32Array(128).fill(1), right = new Float32Array(128).fill(2)
  expect(reader.render(end(doc), left, right, 128)).toBe(true)
  expect(left).toEqual(new Float32Array(128))
  expect(right).toEqual(left)
  feed.close()
})

it('rejects cancelled transport and render before spinning up a worker', async () => {
  const state = fixture()
  const abort = new AbortController()
  abort.abort()
  await expect(exportMix(state, wasm, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
  await expect(openTransport(state, wasm, 0, 10, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
})

it('propagates a short read without playing or rendering missing samples', async () => {
  const { doc, media } = fixture()
  const src = media.get('stereo')!
  if (Array.isArray(src)) throw Error('Expected Blob fixture.')
  vi.spyOn(src.planes[0], 'slice').mockReturnValue(new Blob())
  const engine = new PageMixer(wasm, { doc, media })
  await expect(engine.page(0, 2000)).rejects.toThrow('Incomplete')
  await expect(renderWav(wasm, { doc, media })).rejects.toThrow('Incomplete')
})

it('reads one page once for 16 tracks sharing a source in a 15-minute session', async () => {
  const frameCount = 900 * RATE
  const plane = new Blob([new Float32Array(PAGE_FRAMES).fill(1/32)])
  const blob = new Blob(Array(Math.ceil(frameCount / PAGE_FRAMES)).fill(plane)).slice(0, frameCount * 4)
  const slice = vi.spyOn(blob, 'slice')
  const media: Media = new Map([['shared', { kind: 'pcm-f32', frames: frameCount, planes: [blob] }]])
  let doc = blank()
  for (let i = 0; i < 16; i++) doc = addTake(doc, 'shared', 'Track ' + i, 0, frameCount)
  const engine = new PageMixer(wasm, { doc, media })
  const start = frameCount - PAGE_FRAMES - 1
  const page = await engine.page(start, frameCount)
  expect(page.left[0]).toBe(.5)
  expect(page.right.at(-1)).toBe(.5)
  expect(slice.mock.calls).toEqual([[start * 4, frameCount * 4 - 4]])
  expect((await engine.page(frameCount - 1, frameCount)).left[0]).toBe(.5)
})

it('loops nonaligned ranges without inserting silence, skipping samples or shifting automation', async () => {
  const {doc,media,memory} = fixture()
  const mixer = new PageMixer(wasm, {doc,media})
  const reference = mixdown(wasm,doc,memory)
  const range = { from: 7119, to: 20220 }
  const length = range.to - range.from
  for (let i = 0; i < 4; i++) {
    const cursor = range.from + PAGE_FRAMES * i
    const page = await mixer.loopPage(cursor,range)
    expect(page.start).toBe(cursor)
    expect(page.final).toBe(false)
    for (const [channel,samples] of [page.left,page.right].entries()) {
      expect(samples.every((sample, j) => sample === reference[channel][range.from + (i * PAGE_FRAMES + j) % length])).toBe(true)
    }
  }
  await expect(mixer.loopPage(0,{from:0,to:3})).rejects.toThrow()
})

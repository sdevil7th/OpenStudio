import { readFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { addTake, blank, diskCopy, edit, FRAME_LIMIT, readFrames, type Media } from '../session'
import { groups } from '../groups'
import { decodeWav } from '../longfiles/wav'
import { PageMixer, renderWav } from '../stream/render'
import { PAGE_FRAMES } from '../stream/reader'
import { defaults, plan, renderName, type RenderOptions } from './plan'

const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm', import.meta.url)))
const frames = PAGE_FRAMES + 5

function fixture() {
  const a = new Float32Array(frames).fill(0.75)
  const b = new Float32Array(frames).fill(0.375)
  a[frames - 1] = -1
  b[frames - 1] = -0.5
  const doc = addTake(addTake(blank(), 'a', '../../Source', 0, frames), 'b', '../../Source', 0, frames)
  const media: Media = new Map([['a', diskCopy([a])], ['b', diskCopy([b])]])
  doc.markers = [
    { id: 'first', name: '../Intro', color: '#ffffff', from: 0, to: 5 },
    { id: 'again', name: '../Intro', color: '#ffffff', from: frames - 6, to: frames },
    { id: 'outside', name: 'Later', color: '#ffffff', from: frames, to: frames + 1 },
  ]
  return { doc, media }
}

const read = async (blob: Blob) => Buffer.from(await blob.arrayBuffer())
async function unzip(blob: Blob) {
  expect(blob.type).toBe('application/zip')
  const buf = await read(blob)
  const count = buf.readUInt16LE(buf.length - 12)
  let offset = 0, dir = buf.readUInt32LE(buf.length - 6)
  const output: Buffer[] = [], paths = new Set<string>()
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(offset)).toBe(0x04034b50)
    expect(buf.readUInt32LE(dir)).toBe(0x02014b50)
    expect(buf.readUInt32LE(dir + 42)).toBe(offset)
    const size = buf.readUInt32LE(offset + 18)
    const n = buf.readUInt16LE(offset + 26)
    const path = buf.toString('ascii', offset + 30, offset + 30 + n)
    expect(path).toMatch(/^\d{3}-[a-zA-Z0-9 _-]+\.wav$/)
    expect(buf.toString('ascii', dir + 46, dir + 46 + n)).toBe(path)
    paths.add(path.toLowerCase())
    const body = buf.subarray(offset + 30 + n, offset + 30 + n + size)
    expect(crc32(body)).toBe(buf.readUInt32LE(offset + 14))
    expect(crc32(body)).toBe(buf.readUInt32LE(dir + 16))
    output.push(body)
    offset += 30 + n + size
    dir += 46 + n
  }
  expect(paths.size).toBe(count)
  expect(dir).toBe(buf.length - 22)
  expect(offset).toBe(buf.readUInt32LE(buf.length - 6))
  return output
}

it('preserves float headroom over full scale without changing limited playback or PCM defaults', async () => {
  const state = fixture()
  const page = await new PageMixer(wasm, state).page(0, frames)
  expect(page.left[0]).toBe(1)
  const pcm = await read(await renderWav(wasm, state))
  expect(pcm.readInt16LE(44)).toBe(32767)
  expect(pcm.readInt16LE(pcm.length - 2)).toBe(-32768)
  const result = await renderWav(wasm, state, undefined, undefined, { ...defaults, depth: 32 })
  const buf = await read(result)
  expect(buf.readUInt16LE(20)).toBe(3)
  expect(buf.readUInt32LE(46)).toBe(frames)
  expect(buf.readFloatLE(58)).toBe(1.125)
  expect(buf.readFloatLE(buf.length - 4)).toBe(-1.5)
  const decoded = await decodeWav(result)
  expect((await readFrames(decoded!, frames - 1, 1))[0][0]).toBe(-1.5)
})

it('measures linked peaks before clipping across pages and preserves the stereo image', async () => {
  const state = fixture()
  const progress: number[] = []
  state.doc.tracks[0].pan = state.doc.tracks[1].pan = -0.5
  const result = await renderWav(wasm, state, v => progress.push(v), undefined,
    { ...defaults, normalizeDb: -3, depth: 32 })
  const gain = 10 ** (-3 / 20)
  const buf = await read(result)
  expect(buf.readFloatLE(58)).toBeCloseTo(0.75 * gain, 6)
  expect(buf.readFloatLE(62)).toBeCloseTo(0.375 * gain, 6)
  expect(buf.readFloatLE(buf.length - 8)).toBeCloseTo(-gain, 6)
  expect(progress.at(-1)).toBe(1)
  expect(progress).toContain(0.5)
  expect(progress.every((n, i) => i === 0 || n > progress[i - 1])).toBe(true)
})

it('folds to mono before quantization, pads an odd 24-bit RIFF and reimports exactly the intended frame count', async () => {
  const state = fixture()
  state.doc.tracks[0].pan = state.doc.tracks[1].pan = -1
  const opts: RenderOptions = { ...defaults, channels: 1, depth: 24 }
  const file = await renderWav(wasm, state, undefined, undefined, opts)
  const bytes = await read(file)
  expect(bytes.length).toBe(44 + frames * 3 + 1)
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8)
  expect(bytes.readUInt32LE(40)).toBe(frames * 3)
  expect(bytes.at(-1)).toBe(0)
  const decoded = await decodeWav(file)
  expect(decoded?.frames).toBe(frames)
  expect((await readFrames(decoded!, 0, 1))[0][0]).toBeCloseTo(0.5625, 6)
  expect((await readFrames(decoded!, frames - 1, 1))[0][0]).toBe(-0.75)
})

it('isolates chosen clips through trim, track, pan, bus and absolute automation, retaining other tracks unchanged', async () => {
  const state = fixture()
  const id = state.doc.tracks[0].clips[0].id
  state.doc = edit(state.doc, id, 'trim-start', frames - 4)
  const track = state.doc.tracks[0]
  track.automation = [{ frame: frames - 4, gain: 0.25 }, { frame: frames - 1, gain: 1 }]
  track.volume = 0.5
  track.bus = 0
  state.doc.buses = groups(state.doc)
  state.doc.buses[0].gain = 0.5
  state.doc.buses[0].pan = 1
  const original = structuredClone(state.doc)
  const options: RenderOptions = { ...defaults, depth: 32, source: 'selected', selected: [id] }
  const result = await read(await renderWav(wasm, state, undefined, undefined, options))
  expect(result.length).toBe(58 + 4 * 8)
  expect(result.readFloatLE(58)).toBe(0)
  expect(result.readFloatLE(62)).toBe(0.75 / 16)
  expect(result.readFloatLE(result.length - 4)).toBe(-0.25)
  expect(state.doc).toEqual(original)
  state.doc.tracks[1].soloed = true
  const silent = await read(await renderWav(wasm, state, undefined, undefined, { ...options, normalizeDb: 0 }))
  expect(silent.subarray(58).every(v => v === 0)).toBe(true)
})

it('shares one normalization gain across all track files with exact positions and no duplicate names', async () => {
  const state = fixture()
  const opts: RenderOptions = { ...defaults, source: 'tracks', depth: 32, normalizeDb: -1 }
  const result = await renderWav(wasm, state, undefined, undefined, opts)
  expect(result.size).toBe(plan(state.doc, undefined, opts).bytes)
  const parts = await unzip(result)
  expect(parts.length).toBe(2)
  expect(parts[0].length).toBe(parts[1].length)
  expect(parts[0].readFloatLE(58)).toBeCloseTo(0.75 * 10 ** (-1 / 20))
  expect(parts[1].readFloatLE(58)).toBe(parts[0].readFloatLE(58) / 2)
})

it('renders each in-bounds region with checked ZIP CRCs and distinct track intersections', async () => {
  const state = fixture()
  const parts = await unzip(await renderWav(wasm, state, undefined, undefined,
    { ...defaults, source: 'regions', channels: 1, depth: 24 }))
  expect(parts.length).toBe(2)
  expect(parts[0].readUInt32LE(40)).toBe(15)
  expect(parts[1].readUInt32LE(40)).toBe(18)
  const cells = [{ track: state.doc.tracks[0].id, region: 'first' }, { track: state.doc.tracks[1].id, region: 'again' }]
  const matrix: RenderOptions = { ...defaults, source: 'matrix', cells, depth: 32 }
  expect(renderName(state.doc, matrix)).toMatch(/\.zip$/)
  const rows = await unzip(await renderWav(wasm, state, undefined, undefined, matrix))
  expect(rows[0].readFloatLE(58)).toBe(0.75)
  expect(rows[1].readFloatLE(rows[1].length - 4)).toBe(-0.5)
  expect(() => plan(state.doc, undefined, { ...matrix, cells: [cells[0], cells[0]] })).toThrow()
  state.doc.tracks[0].muted = true
  expect(() => plan(state.doc, undefined, matrix)).toThrow()
})

it('rejects invalid formats, stale clips, excess output and missing reads before publishing a batch', async () => {
  const state = fixture()
  for (const opts of [{ normalizeDb: 1 }, { normalizeDb: NaN }, { depth: 32, dither: true },
    { channels: 5 }, { source: 'missing' }, { source: 'selected', selected: ['expired'] }])
    expect(() => plan(state.doc, undefined, { ...defaults, ...opts } as RenderOptions)).toThrow()
  const extended = addTake(blank(), 'long', 'Track', 0, FRAME_LIMIT)
  extended.markers = state.doc.markers!.slice(0, 2).map(m => ({ ...m, to: FRAME_LIMIT }))
  expect(() => plan(extended, undefined, { ...defaults, depth: 32, source: 'regions' })).toThrow('1 GiB')
  const b = state.media.get('b')!
  if (Array.isArray(b)) throw Error('Expected stored PCM')
  vi.spyOn(b.planes[0], 'slice').mockReturnValue(new Blob())
  await expect(renderWav(wasm, state, undefined, undefined, { ...defaults, source: 'tracks' })).rejects.toThrow('Incomplete')
})

it('dithers bounded integer values without wrapping the rails', async () => {
  const state = fixture()
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.999)
  try {
    random.mockReturnValueOnce(0.998).mockReturnValueOnce(0)
    const bytes = await read(await renderWav(wasm, state, undefined, undefined, { ...defaults, dither: true }))
    expect(random).toHaveBeenCalled()
    expect(bytes.readInt16LE(44)).toBe(32767)
    expect(bytes.readInt16LE(bytes.length - 2)).toBe(-32768)
  } finally { random.mockRestore() }
})

for(const rate of [32000,44100,88200,96000] as const) {
  it('preserves absolute phase over streaming windows at '+rate,async()=>{
    const from=31, to=from+48001
    const a=Float32Array.from({length:to+1},(_,i)=>.5*Math.sin((i-from)*2*Math.PI*701/48000))
    const state={doc:addTake(blank(),'a','Probe',0,a.length),media:new Map([['a',diskCopy([a])]])}
    const steps:number[]=[]
    const options:RenderOptions={...defaults,rate,depth:32}
    const buf=await read(await renderWav(wasm,state,x=>steps.push(x),{from,to},options))
    const count=Math.round((to-from)*rate/48000)
    expect(steps.at(-1)).toBe(1)
    expect(steps.every((v,i)=>!i || steps[i-1]<v)).toBe(true)
    expect(buf.readUInt32LE(24)).toBe(rate)
    expect(buf.readUInt32LE(28)).toBe(rate*8)
    expect(buf.readUInt32LE(46)).toBe(count)
    expect(buf.length).toBe(58+count*8)
    let error=0
    for(let i=128;i<count-128;i++) {
      error=Math.max(error,Math.abs(buf.readFloatLE(58+8*i)-.5*Math.sin(2*Math.PI*701*i/rate)))
    }
    expect(error).toBeLessThan(.00001)
  })
}
it('rejects out-of-band energy and does not read into unselected neighbors',async()=>{
  const pcm=Float32Array.from({length:48000},(_,i)=>i<5000 || i>=40000?1:Math.sin(i*2*Math.PI*19000/48000))
  const state={doc:addTake(blank(),'a','Probe',0,pcm.length),media:new Map([['a',[pcm]]])}
  const opts:RenderOptions={...defaults,rate:32000,depth:32,channels:1}
  const data=await read(await renderWav(wasm,state,undefined,{from:5000,to:40000},opts))
  let peak=0
  for(let i=128;i<data.readUInt32LE(46)-128;i++) peak=Math.max(peak,Math.abs(data.readFloatLE(58+i*4)))
  expect(peak).toBeLessThan(.001)
  pcm.fill(0,5000,40000)
  const silent=await read(await renderWav(wasm,state,undefined,{from:5000,to:40000},opts))
  expect(silent.subarray(58).every(x=>x===0)).toBe(true)
})
it('plans odd mono padding, shared peak normalization and correct region CRC after conversion',async()=>{
  const state=fixture()
  const opts:RenderOptions={...defaults,source:'regions',rate:44100,channels:1,depth:24,normalizeDb:-6}
  const output=await renderWav(wasm,state,undefined,undefined,opts)
  expect(output.size).toBe(plan(state.doc,undefined,opts).bytes)
  const files=await unzip(output)
  expect(files.map(b=>b.readUInt32LE(40))).toEqual([15,18])
  expect(files[0].length).toBe(60)
  expect(files[1].length).toBe(62)
  expect(()=>plan(state.doc,undefined,{...opts,rate:111 as 44100})).toThrow(/format/)
})

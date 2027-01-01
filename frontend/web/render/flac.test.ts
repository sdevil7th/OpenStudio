import { readFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { addTake, blank, diskCopy, FRAME_LIMIT, type Media } from '../session'
import { renderWav } from '../stream/render'
import { flacBound, flacWriter } from './flac'
import { checkFormat, defaults, plan, renderName, type RenderOptions } from './plan'
import { changePreset, readPresets } from './presets'
import { outputRates, type OutputRate } from './rate'

const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
const bytes = async (result:Blob) => Buffer.from(await result.arrayBuffer())

function encode(pcm:Buffer,depth:16|24,channels:1|2,rate:OutputRate,page=3289) {
  const stride = channels*depth/8
  const parts:Buffer[] = []
  const writer = flacWriter(rate,channels,depth,pcm.length/stride,b => {
    expect(b.length).toBeLessThanOrEqual(128*1024)
    parts.push(Buffer.from(b))
  })
  for (let i=0; i<pcm.length; i+=stride*page) writer.push(pcm.subarray(i,i+stride*page))
  writer.finish()
  expect(() => writer.finish()).toThrow('Incomplete')
  expect(() => writer.push(pcm)).toThrow('Invalid')
  return Buffer.concat(parts)
}

function checkHeader(file:Buffer,channels:number,rate:number,depth:number,frames:number) {
  expect(file.toString('ascii',0,4)).toBe('fLaC')
  expect(file.readUInt32BE(4)).toBe(0x80000022)
  expect(file.readUInt16BE(8)).toBe(4096)
  expect(file.readUInt16BE(10)).toBe(4096)
  const format = file.readUInt32BE(18)
  expect(format>>>12).toBe(rate)
  expect((format>>>9)&7).toBe(channels-1)
  expect((format>>>4)&31).toBe(depth-1)
  expect(file.readUInt32BE(22)).toBe(frames)
  expect(file.readUInt16BE(42)).toBe(0xfff8)
  expect(file.length).toBeLessThanOrEqual(flacBound(frames,channels,depth))
}

// Independent bit-by-bit, including the appended checksum. A complete
// header/frame has zero remainder for its corresponding generator.
function remainder(data:Buffer,bits:number,poly:number) {
  let c = 0
  for (const byte of data) {
    c ^= byte << (bits-8)
    for (let j=0;j<8;j++) c = (c<<1) ^ (c & (1<<(bits-1)) ? poly : 0)
  }
  return c & ((1<<bits)-1)
}

it('accepts just one sample up to the fixed frame length, with both checksums and exact short-block codes',()=>{
  for (const n of [1,2,15,16,255,256,257,4095,4096]) {
    const file = encode(Buffer.alloc(n*6),24,2,96000)
    checkHeader(file,2,96000,24,n)
    const length = n===4096 ? 6 : n<=256 ? 7 : 8
    const frame = file.subarray(42)
    expect(frame[2] >>> 4).toBe(n===4096 ? 12 : n<=256 ? 6 : 7)
    if (n!==4096) expect(frame.readUIntBE(5,length-6)).toBe(n-1)
    expect(remainder(frame.subarray(0,length),8,7)).toBe(0)
    expect(remainder(frame,16,0x8005)).toBe(0)
    expect(frame.length).toBe(length+10)
    frame[frame.length-1] ^= 4
    expect(remainder(frame,16,0x8005)).not.toBe(0)
  }
})

it('keeps byte order and short final frames independent of page cuts, including incompressible samples',()=>{
  let seed = 12
  for (const depth of [16,24] as const) {
    const frames = 72019
    const source = Buffer.alloc(frames*2*depth/8)
    for (let i=0;i<source.length;i++) {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0
      source[i] = seed>>>24
    }
    const batch = encode(source,depth,2,32000,16384)
    checkHeader(batch,2,32000,depth,frames)
    expect(batch[48]).toBe(2) // independent verbatim, no wasted bits
    expect(encode(source,depth,2,32000,71).equals(batch)).toBe(true)
    const silence = encode(Buffer.alloc(source.length),depth,2,32000)
    expect(silence.length).toBeLessThan(source.length/100)
  }
})

it('rejects wrong lengths, unsupported formats and over-budget batches before any frame export',()=>{
  const out = vi.fn()
  for (const n of [0,1.2,NaN,0xffffffff]) expect(()=>flacWriter(48000,1,24,n,out)).toThrow()
  expect(()=>flacWriter(48000,1,32,10,out)).toThrow()
  const writer = flacWriter(48000,2,24,32,out)
  expect(()=>writer.push(Buffer.alloc(7))).toThrow()
  expect(()=>writer.push(Buffer.alloc(33*6))).toThrow()
  writer.push(Buffer.alloc(31*6))
  expect(()=>writer.finish()).toThrow('Incomplete')
  expect(out).not.toHaveBeenCalled()
  const doc = addTake(addTake(blank(),'a','A',0,FRAME_LIMIT),'b','B',0,FRAME_LIMIT)
  expect(()=>plan(doc,undefined,{...defaults,codec:'flac',depth:32})).toThrow('FLAC supports')
  expect(()=>checkFormat({...defaults,codec:'mp3' as 'wav'})).toThrow('Unsupported')
  expect(()=>plan(doc,undefined,{...defaults,codec:'flac',source:'tracks',depth:24,rate:96000})).toThrow('1 GiB')
})

function fixture() {
  const frames = 19015
  const a = Float32Array.from({length:frames},(_,i)=>.7*Math.sin(i*.0134))
  const b = Float32Array.from({length:frames},(_,i)=>.03*Math.sin(i*.1))
  const doc = addTake(addTake(blank(),'a','Lead',0,frames),'b','Layer',0,frames)
  const media:Media = new Map([['a',diskCopy([a,b])],['b',diskCopy([b])]])
  doc.markers = [{id:'half',name:'Half',color:'#ffffff',from:400,to:17001}]
  return {doc,media}
}

it('encodes the identical bounded PCM used by normalized WAV renders at every output rate, channel count and depth',async ()=>{
  const state = fixture()
  const span = {from:127,to:19012}
  for (const rate of outputRates) for (const depth of [16,24] as const) for (const channels of [1,2] as const) {
    const options = {...defaults,rate,channels,depth,normalizeDb:-3}
    const wave = await bytes(await renderWav(wasm,state,undefined,span,options))
    const frames = Math.round((span.to-span.from)*rate/48000)
    const progress:number[] = []
    const result = await renderWav(wasm,state,v=>progress.push(v),span,{...options,codec:'flac'})
    expect(result.type).toBe('audio/flac')
    expect(progress[progress.length-1]).toBe(1)
    expect(progress).toContain(.5)
    const file = await bytes(result)
    checkHeader(file,channels,rate,depth,frames)
    const pcm = wave.subarray(44,44+wave.readUInt32LE(40))
    expect(encode(pcm,depth,channels,rate).equals(file)).toBe(true)
  }
})

it('applies dither before encoding and recalls FLAC device presets without private source fields',async ()=>{
  const state = fixture()
  const options: RenderOptions = {...defaults,source:'selected',selected:[state.doc.tracks[0].clips[0].id],
    channels:1,depth:24,codec:'flac',dither:true}
  let raw:string|null = null
  const device = {getItem:()=>raw,setItem:(_:string,v:string)=>{raw=v}}
  changePreset(device,readPresets(device),'save','Final',options)
  expect(readPresets(device).entries[0]).toEqual({name:'Final',codec:'flac',channels:1,depth:24,dither:true})
  expect(raw).not.toContain(options.selected![0])
  let alternate = false
  const random = vi.spyOn(Math,'random').mockImplementation(()=> (alternate=!alternate) ? .9 : .1)
  try {
    const wave = await bytes(await renderWav(wasm,state,undefined,undefined,{...options,codec:'wav'}))
    const file = await bytes(await renderWav(wasm,state,undefined,undefined,options))
    expect(encode(wave.subarray(44,44+wave.readUInt32LE(40)),24,1,48000).equals(file)).toBe(true)
    expect(renderName(state.doc,options)).toMatch(/-selected-mono-24bit\.flac$/)
  } finally { random.mockRestore() }
})

it('stores true compressed size, unique filenames and matching ZIP checksums for tracks, regions and the matrix',async ()=>{
  const state = fixture()
  for (const source of ['tracks','regions','matrix'] as const) {
    const options: RenderOptions = {...defaults,source,codec:'flac',normalizeDb:-1,
      cells:[{track:state.doc.tracks[1].id,region:'half'}]}
    const estimated = plan(state.doc,undefined,options)
    const rendered = await renderWav(wasm,state,undefined,undefined,options)
    expect(rendered.type).toBe('application/zip')
    expect(rendered.size).toBeLessThan(estimated.bytes)
    const file = await bytes(rendered)
    const count = file.readUInt16LE(file.length-12)
    expect(count).toBe(estimated.items.length)
    let offset = 0, directory = file.readUInt32LE(file.length-6)
    for (const item of estimated.items) {
      const n = file.readUInt16LE(offset+26)
      const start = offset+30+n
      expect(file.toString('ascii',offset+30,start)).toBe(item.name)
      expect(item.name).toMatch(/\.flac$/)
      const data = file.subarray(start,start+file.readUInt32LE(offset+18))
      expect(crc32(data)).toBe(file.readUInt32LE(offset+14))
      expect(crc32(data)).toBe(file.readUInt32LE(directory+16))
      expect(file.readUInt32LE(directory+20)).toBe(data.length)
      expect(file.readUInt32LE(directory+42)).toBe(offset)
      checkHeader(data,2,48000,16,item.to-item.from)
      directory += 46+n
      offset = start+data.length
    }
    expect(offset).toBe(file.readUInt32LE(file.length-6))
    expect(directory).toBe(file.length-22)
  }
})

import { expect,it } from 'vitest'
import { aiffToWave, clickSample, compressedHit } from './sample'
import { prepareSample } from './sounds'

function hit(bits:number, stereo:boolean) {
  const channels=stereo?2:1
  const bytes=bits/8*channels*2400
  const data=new Uint8Array(bytes+54)
  const d=new DataView(data.buffer)
  for(const [n,text] of [[0,'FORM'],[8,'AIFFCOMM'],[38,'SSND']] as const) data.set(new TextEncoder().encode(text),n)
  for(const [n,v] of [[4,data.length-8],[16,18],[22,2400],[30,0xbb800000],[42,bytes+8]]) d.setUint32(n,v)
  for(const [n,v] of [[20,channels],[26,bits],[28,0x400e]]) d.setUint16(n,v)
  data[54+(100*channels+channels-1)*bits/8]=64
  return data
}
it.each([8,16,24,32])('converts %i-bit AIFF PCM through the shared click path',async bits=>{
  const sample=await clickSample(new Blob([hit(bits,true)]),new AbortController().signal)
  expect(sample).toHaveLength(2)
  expect(sample[1][100]).toBe(.5)
  expect(sample[0].every(v=>!v)).toBe(true)
  expect(prepareSample(sample)).toHaveProperty('pcm')
})
it('rejects oversized chunks, truncated samples and unbounded compressed headers',()=>{
  const d=new DataView(hit(24,false).buffer)
  for(const [offset,size] of [[42,0xffffffff],[22,5000],[46,0x7fffffff],[4,3]]) {
    const saved=d.getUint32(offset)
    d.setUint32(offset,size)
    expect(()=>aiffToWave(d)).toThrow()
    d.setUint32(offset,saved)
  }
  const stream=new DataView(new ArrayBuffer(72))
  stream.setUint32(0,0x664c6143)
  stream.setUint32(4,34)
  for(const length of [0n,384001n,0xfffffffffn]){
    stream.setBigUint64(18,(48000n<<44n)+length)
    expect(()=>compressedHit(stream)).toThrow()
  }
  stream.setBigUint64(18,(48000n<<44n)+1666n)
  expect(()=>compressedHit(stream)).not.toThrow()
})
it('refuses cancellation before decoding and rejects oversized imports',async()=>{
  await expect(clickSample(new Blob([hit(16,false)]),AbortSignal.abort())).rejects.toThrow()
  await expect(clickSample(new Blob([new Uint8Array(4194305)]),new AbortController().signal)).rejects.toThrow(/4 MiB/)
})

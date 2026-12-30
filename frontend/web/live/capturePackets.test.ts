import { expect, it } from 'vitest'
import { CapturePackets, sealedDuration } from './capturePackets'
import { marks, resolution } from '../hardware/captureTiming'

const size=8192
const packet=(channels:number,block:number,count=size)=>({
  type:'pcm' as const,block,count,through:block*size+count,buffer:new Float32Array(size*channels),
  rightOffset:channels>1?size:0,timingOffset:0,
})

it.each([1,2,4,8])('checks %i input planes, original frame total, sequence and the single short tail',channels=>{
  const packets=new CapturePackets(channels,false,2*size+77)
  const first=packet(channels,0)
  expect(packets.accept(first)).toBe(true)
  expect(packets.accept(first)).toBe(false)
  expect(packets.accept(packet(channels,2))).toBe(false)
  expect(packets.accept(packet(channels,1))).toBe(true)
  expect(packets.accept(packet(channels,2,78))).toBe(false)
  expect(packets.accept(packet(channels,2,77))).toBe(true)
  expect(packets.accept(packet(channels,3))).toBe(false)
  expect(packets.complete(4)).toBe(false)
  expect(packets.complete(3)).toBe(true)
})

it('rejects a modified block length, hidden pin, empty block or invalid timing without advancing',()=>{
  const packets=new CapturePackets(2,false,2*size)
  const first=packet(2,0)
  for(const count of [NaN,Infinity,size+1,size-1,.5,0])expect(packets.accept({...first,count})).toBe(false)
  expect(packets.accept({...first,rightOffset:1})).toBe(false)
  expect(packets.accept({...first,timingOffset:1})).toBe(false)
  expect(packets.accept(packet(1,0))).toBe(false)
  expect(packets.accept(packet(3,0))).toBe(false)
  expect(packets.accept(first)).toBe(true)
  expect(packets.accept(packet(2,1,123))).toBe(true)
  expect(packets.accept(packet(2,2,123))).toBe(false)
})

it('checks raw timing before integer conversion and counts project frames once per clock block',()=>{
  const packets=new CapturePackets(2,true,380)
  const first={...packet(2,0,2*resolution),timingOffset:size*2,buffer:new Float32Array(size*2+marks)}
  first.buffer[first.timingOffset]=180
  for(const invalid of [NaN,Infinity,0,381,380.25,-65536+380,65536+380]){
    first.buffer[first.timingOffset+1]=invalid
    expect(packets.accept(first)).toBe(false)
  }
  first.buffer[first.timingOffset+1]=380
  expect(packets.accept(first)).toBe(true)
  expect(packets.complete(1)).toBe(true)
})

it('enforces exact sealed frames and plane sizes independent of transport time',()=>{
  const plane=new Blob([new Float32Array(size)])
  const pcm={kind:'pcm-f32' as const,planes:[plane,plane],frames:size}
  expect(sealedDuration(pcm,2,size)).toBe(true)
  expect(sealedDuration(pcm,2,size+1)).toBe(false)
  expect(sealedDuration(pcm,1,size)).toBe(false)
  expect(sealedDuration({...pcm,planes:[plane,plane.slice(1)]},2,size)).toBe(false)
})

it('refuses a non-finite sample on any pin before acknowledging a packet, ignoring unused tail capacity',()=>{
  for(const value of [NaN,Infinity,-Infinity])for(const pin of [0,1,7]){
    const packets=new CapturePackets(8,false,2*size)
    const bad=packet(8,1,257)
    bad.buffer[pin*size+256]=value
    expect(packets.accept(packet(8,0))).toBe(true)
    expect(packets.accept(bad)).toBe(false)
    expect(packets.complete(1)).toBe(true)
    bad.buffer[pin*size+256]=.25
    bad.buffer[pin*size+257]=value
    expect(packets.accept(bad)).toBe(true)
    expect(packets.complete(2)).toBe(true)
  }
})

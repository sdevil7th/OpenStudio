import {readFileSync} from 'node:fs'
import {it,expect} from 'vitest'
import {addTake,blank,diskCopy} from '../session'
import {renderWav} from '../stream/render'
import {aiffHeader,inspectAiff} from './aiff'
import {outputRates,encodedFrames} from './rate'
import {plan,defaults,renderName} from './plan'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
const pcm=Float32Array.from([.25,-.75,.1,1,-1,.5,-.8])
const doc=addTake(blank(),'a','Audio',0,pcm.length)
const state={doc,media:new Map([['a',diskCopy([pcm,pcm.map(x=>-x)])]])}

for(const channels of [1,2] as const)for(const depth of [16,24] as const){
  it('encodes signed AIFF with exact rate, pad and channels · '+channels+'ch '+depth+'bit',async()=>{
    const input=channels===1?{doc,media:new Map([['a',diskCopy([pcm])]])}:state
    for(const rate of outputRates) {
      const options={...defaults,channels,depth,rate,codec:'aiff' as const}
      const blob=await renderWav(wasm,input,undefined,undefined,options)
      const frames=encodedFrames(pcm.length,rate)
      const samples=frames*channels
      const bytes=depth/8
      expect(blob.type).toBe('audio/aiff')
      expect(blob.size).toBe(plan(doc,undefined,options).bytes)
      expect(renderName(doc,options)).toMatch(/\.aiff$/)
      expect(await inspectAiff(blob)).toContain(rate+' Hz · '+depth+'-bit PCM · '+frames+' frames')
      const data=Buffer.from(await blob.arrayBuffer())
      expect(data.toString('ascii',8,16)).toBe('AIFFCOMM')
      expect(data.readUInt32BE(4)).toBe(data.length-8)
      expect(data.readUInt32BE(42)).toBe(8+samples*bytes)
      expect(data.readUInt32BE(22)).toBe(frames)
      expect(Number(data.readBigUInt64BE(30))*2**(data.readUInt16BE(28)-16383-63)).toBe(rate)
      if((samples*bytes)&1)expect(data.at(-1)).toBe(0)
      const wav=Buffer.from(await (await renderWav(wasm,input,undefined,undefined,{...options,codec:'wav'})).arrayBuffer())
      const decoded=Array.from({length:samples},(_,i)=>data.readIntBE(54+i*bytes,bytes))
      expect(decoded).toEqual(decoded.map((_,i)=>wav.readIntLE(44+i*bytes,bytes)))
    }
  })
}

it('rejects unsupported depth, invalid dimensions, header corruption and truncation',async()=>{
  expect(()=>plan(doc,undefined,{...defaults,codec:'aiff',depth:32})).toThrow('32-bit')
  for (const args of [[3,1,16],[1,-1,16],[1,1,32],[2,2**32,24],[1,1.5,16]] as const)
    expect(()=>aiffHeader(args[0],args[1],args[2])).toThrow()
  const header=aiffHeader(1,1,24)
  await expect(inspectAiff(new Blob([header,new Uint8Array(3)]))).rejects.toThrow()
  header[0]=0
  await expect(inspectAiff(new Blob([header,new Uint8Array(4)]))).rejects.toThrow()
})

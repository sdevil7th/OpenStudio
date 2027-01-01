import { expect, it, vi } from 'vitest'
import { diskCopy } from '../session'
import { fillPreview, maxPreview, startPreview } from './stemCompare'

const span=(length:number)=>{
  const planes=[new Float32Array(length),new Float32Array(length)]
  return {numberOfChannels:2,length,getChannelData:(c:number)=>planes[c]} as AudioBuffer
}

it('sums only the selected frames, centers mono and tracks a common stereo peak',async()=>{
  const input=span(2),parts=span(2)
  const a=diskCopy([Float32Array.of(0,1,-.25,.5)])
  const b=diskCopy([Float32Array.of(.1,.5,0),Float32Array.of(.9,-.75,.25)])
  expect(await fillPreview(input,[a],2,()=>true)).toBe(1)
  expect(input.getChannelData(0)).toEqual(Float32Array.of(-.25,.5))
  expect(input.getChannelData(1)).toEqual(input.getChannelData(0))
  expect(await fillPreview(parts,[a,b],1,()=>true)).toBe(1.5)
  expect(parts.getChannelData(0)).toEqual(Float32Array.of(1.5,-.25))
  expect(parts.getChannelData(1)).toEqual(Float32Array.of(.25,0))
})

it('stops on an interrupted file read before mixing any pending plane, refusing bad samples and oversize spans',async()=>{
  const source=diskCopy([Float32Array.of(1)])
  const buffer=span(1)
  const active=vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
  expect(await fillPreview(buffer,[source],0,active)).toBeUndefined()
  expect(buffer.getChannelData(0)[0]).toBe(0)
  await expect(fillPreview(buffer,[[Float32Array.of(NaN)]],0,()=>true)).rejects.toThrow(/Invalid/)
  await expect(fillPreview({length:maxPreview+1,numberOfChannels:2} as AudioBuffer,[source],0,()=>true)).rejects.toThrow(/eight/)
})

it('starts both sides on one clock, smoothly switches without restarting and shares attenuation',()=>{
  const gain=()=>({value:0,setTargetAtTime:vi.fn()})
  const gains=[gain(),gain()],starts=[vi.fn(),vi.fn()]
  let i=0,j=0
  const ctx={currentTime:5,createGain:()=>({gain:gains[i++],connect:vi.fn()}),
    createBufferSource:()=>({connect:(target:unknown)=>target,start:starts[j++]})}
  const flip=startPreview(ctx as unknown as AudioContext,span(100),span(100),2,vi.fn())!
  for(const start of starts)expect(start).toHaveBeenCalledWith(5.04)
  expect(gains.map(g=>g.value)).toEqual([.25,0])
  ctx.currentTime=5.3
  flip('parts')
  ctx.currentTime=5.4
  flip('input')
  expect(gains[0].setTargetAtTime.mock.calls).toEqual([[0,5.3,.004],[.25,5.4,.004]])
  expect(gains[1].setTargetAtTime.mock.calls).toEqual([[.25,5.3,.004],[0,5.4,.004]])
  for(const start of starts)expect(start).toHaveBeenCalledTimes(1)
})

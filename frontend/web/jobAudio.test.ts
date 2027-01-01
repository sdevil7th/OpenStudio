import {expect,it,vi} from 'vitest'
import {jobAudio} from './jobAudio'
import {wav} from './wav'

it('refuses a small low-rate reply past the two-minute limit without reading its PCM',async()=>{
  const file=wav([new Float32Array(8000*120+1)])
  const view=new DataView(file)
  view.setUint32(24,8000,true)
  view.setUint32(28,16000,true)
  const reply=new Blob([file])
  const reads=vi.spyOn(reply,'slice')
  await expect(jobAudio(reply,new AbortController().signal)).rejects.toThrow(/120 seconds/)
  expect(reads.mock.calls.length).toBeGreaterThan(0)
  expect(reads.mock.calls.every(([,end])=>end!==undefined&&end<=44)).toBe(true)
})

it('bounds the preview against both channels and retains the original float reply for insertion',async()=>{
  const file=wav([new Float32Array(4),new Float32Array(4)])
  const view=new DataView(file)
  view.setUint16(20,3,true)
  view.setUint32(28,48000*8,true)
  view.setUint16(32,8,true)
  view.setUint16(34,32,true)
  for(const [i,value] of [.5,.25,1,-8].entries())view.setFloat32(44+i*4,value,true)
  const audio=await jobAudio(new Blob([file]),new AbortController().signal)
  expect(audio.previewGain).toBe(.05)
  expect(audio.sound.map(channel=>Array.from(channel))).toEqual([[.5,1],[.25,-8]])
  view.setFloat32(44,Infinity,true)
  await expect(jobAudio(new Blob([file]),new AbortController().signal)).rejects.toThrow(/Invalid WAV/)
})

it('aborts on a late PCM read without producing a partially decoded candidate',async()=>{
  const controller=new AbortController()
  const source=new Blob([wav([new Float32Array(65537)])])
  const slice=source.slice.bind(source)
  const reads=vi.spyOn(source,'slice').mockImplementation((from,to)=>{
    if(from===44) controller.abort(Error('cancel fixture'))
    return slice(from,to)
  })
  await expect(jobAudio(source,controller.signal)).rejects.toThrow('cancel fixture')
  expect(reads.mock.calls.at(-1)?.[0]).toBe(44)
})

import {expect,it} from 'vitest'
import {pictureCuts,pictureGuide,picturePackage} from './picturePackage'
import {waveHeader} from '../stream/containers'

const file=new File([], 'private-camera-code.mov')
const link={file,at:-12001,length:144000,trim:{from:24000,to:60000}}
const mix=new Blob([waveHeader(2,144000,16),new Uint8Array(144000*4)])
it('clips a signed source at project zero without discarding a fractional sample position',()=>{
  const cuts=pictureCuts(link,144000)
  expect(cuts.audio).toEqual({from:0,to:23999})
  expect(cuts.picture).toEqual({from:36001,to:60000})
  expect(pictureGuide(cuts)).toContain('0.750021')
})
it('clamps a late movie to the end of the audio and keeps source and project clocks distinct',()=>{
  const cuts=pictureCuts({...link,at:124001},144000)
  expect(cuts.audio).toEqual({from:124001,to:144000})
  expect(cuts.picture).toEqual({from:24000,to:43999})
  expect(pictureGuide(cuts)).toContain('atrim=start_sample=124001:end_sample=144000')
})
it('rejects a missing duration, stale trim, disjoint clocks or a malformed render',async()=>{
  for(const item of [{at:-36000},{at:144000},{length:40000},{length:undefined},{at:NaN}])
    expect(()=>pictureCuts({...link,...item},144000)).toThrow()
  const signal=new AbortController().signal
  const wrong=new Blob([waveHeader(1,288000,16),new Uint8Array(144000*4)])
  await expect(picturePackage(link,wrong,signal,()=>{})).rejects.toThrow('stereo')
})
it('never copies source names or movie bytes and respects an abort at final progress',async()=>{
  const secret=new File(['no movie bytes'],'private-camera-code.mov')
  const source={...link,file:secret}
  const ctl=new AbortController()
  const result=await picturePackage(source,mix,ctl.signal,()=>{})
  expect(result.type).toBe('application/zip')
  expect(await result.text()).not.toMatch(/private-camera-code|no movie bytes/)
  await expect(picturePackage(link,mix,ctl.signal,n=>{if(n===1)ctl.abort()})).rejects.toMatchObject({name:'AbortError'})
})

import {expect,it} from 'vitest'
import {RATE} from '../session'
import {TakeEnvelope} from './take'

it('draws the louder side from the saved stereo block and drops the input arrays',()=>{
  const wave=new TakeEnvelope()
  const left=new Float32Array(256)
  const right=new Float32Array(256)
  right[127]=-.5
  left[128]=1.1
  expect(wave.append(left,right)).toBeCloseTo(1.1)
  right.fill(0)
  left.fill(0)
  expect(wave.path(0,500,RATE/128)).toBe('M0.5 26v48M1.5 2v96')
  expect(wave.path(1,2,RATE/128)).toBe('M0.5 2v96')
  expect(wave.path(0,500,RATE/256)).toBe('M0.5 2v96')
})

it('maps clock-following intervals onto the project and keeps tail samples in a partial block',()=>{
  const wave=new TakeEnvelope()
  wave.append(new Float32Array(256),undefined,new Uint16Array([256,384]))
  wave.append(new Float32Array([1]),undefined,new Uint16Array([1]))
  expect(wave.frames).toBe(385)
  expect(wave.path(2,6,RATE/128)).toBe('M0.5 49v2M1.5 2v96')
  expect(wave.path(4,6,RATE/128)).toBe('')
})

it('includes peaks only present on additional interface tracks',()=>{
  const wave=new TakeEnvelope()
  const quiet=new Float32Array(256),loud=new Float32Array(256)
  loud[200]=-1
  expect(wave.append(quiet,quiet,undefined,[quiet,loud])).toBe(1)
  expect(wave.path(0,30,RATE/128)).toBe('M0.5 49v2M1.5 2v96')
})

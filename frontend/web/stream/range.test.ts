import {expect,it} from 'vitest'
import {chooseRange,finishPunch,type Range} from './range'

const loop:Range={from:1200,to:49200,mode:'loop'}
const punch:Range={from:13000,to:25000,mode:'punch'}

it('pauses the prior loop during punch and restores it after a matching full take',()=>{
  const armed=chooseRange(chooseRange({},loop),punch)
  expect(armed).toEqual({active:punch,pausedLoop:loop})
  const resized={...punch,to:36789}
  const later=chooseRange(armed,resized)
  expect(later).toEqual({active:resized,pausedLoop:loop})
  expect(finishPunch(later,punch,49200)).toBe(later)
  expect(finishPunch(later,resized,49200)).toEqual({active:loop})
  expect(finishPunch(armed,punch,49199)).toEqual({})
  expect(finishPunch(armed,punch,0)).toEqual({})
})

it('never revives a cleared loop, a previous project range or a superseded punch',()=>{
  const armed=chooseRange({active:loop},punch)
  const cleared=chooseRange(armed)
  expect(cleared).toEqual({})
  expect(finishPunch(cleared,punch,70000)).toBe(cleared)
  expect(chooseRange(armed,loop)).toEqual({active:loop})
  expect(finishPunch(chooseRange({},punch),punch,70000)).toEqual({})
})

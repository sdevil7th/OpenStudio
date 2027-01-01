import {expect,it} from 'vitest'
import {signInWait} from './retry'

it('uses the longer of the local cooldown and a bounded sign-in service deadline',()=>{
  const now=Date.UTC(2026,10,3,4,5,6)
  const date=new Date(now+675000).toUTCString()
  expect(signInWait(date,300000,now)).toBe(675000)
  expect(signInWait('30')).toBe(300000)
  expect(signInWait(null)).toBe(300000)
  expect(signInWait('not a delay')).toBe(300000)
  expect(signInWait('1000000')).toBe(86400000)
})

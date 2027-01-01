import { expect, it } from 'vitest'
import { RATE, FRAME_LIMIT } from '../session'
import { recordPlan } from './recordPlan'

const available={start:0,tracks:0,clips:1,bytes:RATE*4*120,following:false}
const mono={mode:'mono'} as const
const four={mode:'stereo' as const,separate:true as const,patch:{width:4,left:1,right:4,extra:[2,3]}}
it('shows only project capacity when storage is unknown, with channel and timeline limits',()=>{
  expect(recordPlan(available,mono)).toEqual({frames:RATE*120,estimated:false})
  expect(recordPlan(available,four).frames).toBe(RATE*30)
  expect(recordPlan({...available,start:FRAME_LIMIT-800},mono).frames).toBe(800)
  expect(recordPlan({...available,start:FRAME_LIMIT},mono).error).toMatch(/earlier/)
})
it('maps each separate destination against both project limits and leaves space for a second copy',()=>{
  expect(recordPlan({...available,tracks:29},four).error).toMatch(/4 free/)
  expect(recordPlan({...available,clips:509},four).error).toMatch(/512/)
  const space={quota:1024*1024*8,usage:0}
  const normal=recordPlan(available,four,space)
  expect(normal.estimated).toBe(true)
  expect(normal.frames).toBe(Math.floor(4*1024*1024/2.2/4/4))
  expect(recordPlan({...available,following:true},four,space).frames).toBe(Math.floor(4*1024*1024/4.6/4/4))
  expect(recordPlan(available,four,{...space,usage:4*1024*1024}).error).toMatch(/Insufficient/)
})
it('accepts short punch ranges only if the entire punch fits',()=>{
  expect(recordPlan({...available,start:333,punchEnd:432},mono).frames).toBe(99)
  expect(recordPlan({...available,punchEnd:RATE*31},four).error).toMatch(/capacity/)
})

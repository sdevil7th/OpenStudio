import {expect,it} from 'vitest'
import {quarterFrames} from './timecode'

function locate(rate:number,h:number,m:number,s:number,f:number){
  const read=quarterFrames()
  const parts=[f&15,f>>4,s&15,s>>4,m&15,m>>4,h&15,(rate<<1)|(h>>4)]
  return parts.map((d,i)=>read(Uint8Array.of(241,i*16+d),i*10)).pop()
}
it('maps encoded positions at all four rates without cumulative rounding',()=>{
  expect(locate(0,0,0,0,6)?.frame).toBe(12000)
  expect(locate(1,20,2,1,1)?.frame).toBe((20*3600+121)*48000+1920)
  expect(locate(2,0,1,0,2)?.frame).toBe(2882880)
  expect(locate(2,1,0,0,0)?.frame).toBe(Math.round(107892*48000*1001/30000))
  expect(locate(3,0,0,0,29)?.frame).toBe(46400)
  expect(()=>locate(2,0,1,0,1)).toThrow()
  expect(()=>locate(0,0,0,0,24)).toThrow()
  expect(()=>locate(3,24,0,0,0)).toThrow()
})
it('ignores partial, stale or reversed cycles until a new forward timestamp',()=>{
  const read=quarterFrames()
  const step=(i:number,t:number)=>read(Uint8Array.of(241,i<<4),t)
  for(const i of [7,6,5,4,3,2,1,0,2,3,4,5,6,7])expect(step(i,0)).toBeUndefined()
  for(let i=0;i<8;i++)expect(step(i,i<4?0:300)).toBeUndefined()
  for(let i=0;i<7;i++){step(i,400);read(Uint8Array.of(248),400)}
  expect(step(7,400)?.frame).toBe(0)
})

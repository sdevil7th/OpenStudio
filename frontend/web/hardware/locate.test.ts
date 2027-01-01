import { expect,it } from 'vitest'
import { blank,addTake,RATE } from '../session'
import { locateFrame } from './Locate'

it('maps both position bytes through tempo changes, ignoring unrelated or incomplete messages',()=>{
  const doc=addTake(blank(),'a','A',0,60*RATE)
  doc.tempo=120
  doc.tempoMarkers=[{id:'m',frame:RATE,tempo:60}]
  expect(locateFrame(doc,Uint8Array.of(242,4,0))?.frame).toBe(RATE/2)
  expect(locateFrame(doc,Uint8Array.of(242,12,1))).toEqual({position:140,frame:34*RATE})
  for(const bytes of [[248],[144,60,99],[242,1],[242,2,128]]) expect(locateFrame(doc,Uint8Array.from(bytes))).toBeUndefined()
  expect(()=>locateFrame(doc,Uint8Array.of(242,127,127))).toThrow(/past/)
})

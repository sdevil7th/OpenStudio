import {it,expect} from 'vitest'
import {addTake,blank,RATE} from '../session'
import {archive,unpack} from '../archive'
import {readCues,subtitles,currentCue,checkCues} from './cues'
import {editTime} from './timeSelection'

it('preserves desktop subtitle timing through archive and silence insertion/removal',async()=>{
  const doc=addTake(blank(),'pcm','Take',0,2*RATE)
  const media=new Map([['pcm',[new Float32Array(RATE*2)]]])
  doc.cues=readCues('1\n00:00:00,090 --> 00:00:00,310\nHello\nworld','srt')
  const reopened=await unpack(archive(doc,media))
  expect(reopened.doc.cues).toEqual(doc.cues)
  const span={from:0,to:RATE}
  const shifted=editTime(reopened,span,'insert')
  expect(currentCue(shifted.next.doc.cues!,RATE+.1*RATE)).toBe('Hello\nworld')
  const restored=editTime(shifted.next,span,'remove')
  expect(subtitles(restored.next.doc.cues!)).toBe(subtitles(doc.cues))
  expect(()=>checkCues([...doc.cues!,...doc.cues!])).toThrow()
  expect(()=>checkCues([{...doc.cues![0],from:-1}])).toThrow()
})

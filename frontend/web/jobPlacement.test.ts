import {expect,it} from 'vitest'
import {addTake,blank,FRAME_LIMIT,TRACK_LIMIT} from './session'
import {jobPlacement} from './jobPlacement'

it('uses the saved insertion frame, including fractional markers and changes only inside each output',()=>{
  const doc=blank()
  doc.tempoMarkers=[{id:'a',frame:10,tempo:109.9},{id:'b',frame:30,tempo:120}]
  doc.meterMarkers=[{id:'m',frame:10,numerator:3,denominator:4,accents:[true,false,false]},
    {id:'n',frame:30,numerator:2,denominator:4,accents:[true,false]}]
  expect(jobPlacement(doc,0,10,2)).toMatchObject({tempo:120,meter:'4/4',tempoChange:false,meterChange:false})
  expect(jobPlacement(doc,10,20,2)).toMatchObject({tempo:109.9,meter:'3/4',tempoChange:false,meterChange:false,bytes:160,end:30})
  expect(jobPlacement(doc,10,21,1)).toMatchObject({tempoChange:true,meterChange:true,bytes:84,end:31})
})

it('guards insertion using the actual return length and remaining track and clip slots',()=>{
  const doc=addTake(blank(),'a','Test',0,48)
  expect(jobPlacement(doc,FRAME_LIMIT-48,48,1).issue).toBe('')
  expect(jobPlacement(doc,FRAME_LIMIT-48,49,1).issue).toMatch(/30-minute/)
  const row=doc.tracks[0]
  expect(jobPlacement({...doc,tracks:Array(TRACK_LIMIT).fill(row)},0,48,1).issue).toMatch(/track/)
  row.clips=Array(512).fill(row.clips[0])
  expect(jobPlacement(doc,0,48,1).issue).toMatch(/clip slot/)
  row.clips.pop()
  expect(jobPlacement(doc,0,48,1).issue).toBe('')
})

it('rounds only model targets, preserving the exact project frame and fractional alternate tempos',async()=>{
  const {musicTarget,musicTempos}=await import('./jobPlacement')
  const span={from:24001,to:24001+480000+1}
  expect(musicTarget(span)).toEqual({...span,seconds:11,issue:''})
  expect(musicTarget({from:0,to:1}).seconds).toBe(10)
  expect(musicTarget({from:0,to:60*48000}).issue).toBe('')
  expect(musicTarget({from:0,to:60*48000+1}).issue).toMatch(/60 seconds/)
  expect(musicTarget({from:FRAME_LIMIT-1,to:FRAME_LIMIT}).issue).toMatch(/30 minutes/)
  expect(musicTarget({from:0,to:0}).issue).toMatch(/selection/)
  expect(musicTempos(131.5).map(t=>t.bpm)).toEqual([66,132,263])
  expect(musicTempos(30).map(t=>t.allowed)).toEqual([false,true,true])
  expect(musicTempos(150.3).map(t=>t.allowed)).toEqual([true,true,false])
})

it('offers only an exact shorter range at the encrypted request start',async()=>{
  const {musicTrim}=await import('./jobPlacement')
  expect(musicTrim(17,50,{from:17,to:66})).toBe(49)
  expect(musicTrim(17,50,{from:17,to:18})).toBe(1)
  for(const span of [undefined,{from:16,to:66},{from:17,to:17},{from:17,to:67},{from:17,to:68},{from:17,to:44.5}])
    expect(musicTrim(17,50,span)).toBeUndefined()
  expect(musicTrim(FRAME_LIMIT-4,20,{from:FRAME_LIMIT-4,to:FRAME_LIMIT})).toBe(4)
})

it('offers a linked speech trim at the exact cue end regardless of musical selection',async()=>{
  const {reviewTrim}=await import('./jobPlacement')
  const cue={id:'line',to:1002}
  const speech={kind:'speech' as const,start:18,cue}
  const range={from:18,to:400}
  expect(reviewTrim(speech,985,range)).toBe(1002)
  expect(reviewTrim(speech,984,range)).toBeUndefined()
  expect(reviewTrim({...speech,cue:undefined},985,range)).toBeUndefined()
  expect(reviewTrim({...speech,kind:'translation'},985,range)).toBeUndefined()
  expect(reviewTrim({kind:'music',start:18},985,range)).toBe(400)
  expect(reviewTrim({kind:'music',start:18},985,{from:19,to:400})).toBeUndefined()
  for(const to of [18,65,510.2,FRAME_LIMIT+1]){
    expect(reviewTrim({...speech,cue:{...cue,to}},FRAME_LIMIT,range)).toBeUndefined()
  }
  expect(reviewTrim({...speech,start:FRAME_LIMIT-48,cue:{...cue,to:FRAME_LIMIT}},49)).toBe(FRAME_LIMIT)
})

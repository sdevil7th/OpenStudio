import {expect,it} from 'vitest'
import {blank,addTake,diskCopy,RATE,TRACK_LIMIT,type Session} from '../session'
import {recordedTake,type Draft} from '../library'
import {recordingIdentity,recordingLayout,recordingSeal,verifyReceipt} from '../recordingSeal'
import {guidedPlan} from './guidedCue'
import {approveSelections} from './dialogueReview'
import {reviewTake,type Cue} from './cues'

const cue:Cue={id:'cue',text:'A line',from:0,to:12000,line:{speaker:'Actor',language:'en'}}
const doc:Session={...addTake(blank(),'bed','Bed',0,RATE*5),countIn:2,cues:[cue]}
const input={mode:'mono'} as const
const options={input,following:false,bytes:RATE*10*4}
it('explains the count-in and computes the real punch lead at zero and later',()=>{
  expect(guidedPlan(doc,cue,options)).toEqual({lead:0,count:2,destination:2})
  for(const from of [1,16000,2*RATE,4*RATE]){
    const next={...cue,from,to:from+RATE}
    const plan=guidedPlan({...doc,countIn:undefined,cues:[next]},next,options)
    expect(plan.lead).toBe(Math.min(2*RATE,from))
    expect(plan.count).toBe(0)
  }
})
it('refuses stale, sub-250 ms or out-of-song lines, split inputs, clock follow and overcommit',()=>{
  expect(()=>guidedPlan(doc,{...cue},options)).toThrow('changed')
  for(const to of [11999,5*RATE+1]){
    const next={...cue,to}
    expect(()=>guidedPlan({...doc,cues:[next]},next,options)).toThrow('250 ms')
  }
  expect(()=>guidedPlan(doc,cue,{...options,input:{mode:'stereo',separate:true}})).toThrow('separate')
  expect(()=>guidedPlan(doc,cue,{...options,following:true})).toThrow('clock')
  expect(()=>guidedPlan(doc,cue,{...options,bytes:47999})).toThrow('capacity')
  expect(()=>guidedPlan({...doc,tracks:Array(TRACK_LIMIT).fill(doc.tracks[0])},cue,options)).toThrow('free')
})

const candidate:Draft={name:'ADR take 2',dialogue:1,revision:1,project:doc.id,checked:1,
  asset:'voice',channels:1,start:cue.from,correction:0}
const previous={doc,media:new Map([['bed',[new Float32Array(5*RATE)]]])}
it('preserves a single dry candidate in its own muted track and leaves prior approval unchanged',()=>{
  const old={...cue,take:reviewTake(cue,doc.tracks[0].clips[0])}
  const next=recordedTake({...previous,doc:{...doc,cues:[old]}},candidate,[new Float32Array(12000)])
  expect(next.doc.tracks[0]).toBe(doc.tracks[0])
  expect(doc.tracks[0].muted).toBe(false)
  expect(next.doc.tracks[1].muted).toBe(true)
  expect(next.doc.cues).toEqual([old])
  const clip=next.doc.tracks[1].clips[0]
  const approved=approveSelections(next.doc,[{cue:old,take:reviewTake(old,clip)}])
  expect(approved[0].take?.clip).toBe(clip.id)
  expect(approved[0].alternates).toEqual([old.take])
  expect(next.doc.tracks[1].muted).toBe(true)
})
it('protects the mute intent in the assignment receipt and installs a recovered partial muted',()=>{
  const {dialogue:_dialogue,...ordinary}=candidate
  const receipt=recordingIdentity(candidate)
  expect(recordingIdentity(ordinary)).toBe(JSON.stringify([1,doc.id,candidate.name,0,0,null,1,'voice',null,null,null,1]))
  expect(()=>verifyReceipt(ordinary,receipt,[1,2333],1,2333)).toThrow('changed')
  for(const patch of [{dialogue:0},{speed:'pitch'},{secondAsset:'other',channels:2},{correction:1}])
    expect(()=>recordingLayout({...candidate,...patch} as Draft)).toThrow()
  const source=diskCopy([new Float32Array(2333)])
  const recovered=recordedTake(previous,{...candidate,name:candidate.name+' (recovered)'},source)
  expect(recovered.doc.tracks[1]).toMatchObject({name:'ADR take 2 (recovered)',muted:true,clips:[{length:2333,start:0}]})
  expect(recovered.doc.cues?.[0].take).toBeUndefined()
  expect(()=>recordingSeal(candidate,1,2333)(candidate,[0],{revision:1,doc},recovered,receipt,[1,2333])).not.toThrow()
})

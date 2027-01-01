import {it,expect} from 'vitest'
import {FRAME_LIMIT,RATE} from './session'
import {type Brief,bindSource,verifySource} from './textJob'
import {translationCue} from './translationCue'

const first={id:'a',text:'Hey',from:0,to:RATE,line:{speaker:'One',language:'en'}}
const second={...first,id:'b',from:48,to:2*RATE,line:{speaker:'Two',language:'en-US'},
  take:{clip:'take',asset:'asset',offset:0,length:1000,start:0,from:48,to:2*RATE}}
const doc={id:'test',cues:[first,second]}
const job:Brief={project:doc.id,kind:'translation',start:second.from,text:first.text,seconds:10,tempo:100,source:'en',target:'ar'}

it('uses a detached request’s own start even when several speakers say the same words',()=>{
  const {cue,cues}=translationCue(doc,job,'  مرحبا  ','new')
  expect(cue).toEqual({id:'new',text:'مرحبا',from:48,to:48+4*RATE})
  expect(cues).toEqual([first,second,cue])
  expect(doc.cues).toEqual([first,second])
})

it('retains the linked speaker, interval and approval on the original only, and revalidates the review',async()=>{
  const brief=await bindSource({...job,cue:{id:'b',to:second.to}},doc)
  expect(await verifySource(brief,doc)).toBe(second)
  const {cue,cues}=translationCue(doc,brief,'أهلا\nبك','proposal')
  expect(cue).toEqual({id:'proposal',text:'أهلا\nبك',from:48,to:second.to,line:{speaker:'Two',language:'ar'}})
  expect(cues[1]).toBe(second)
  for(const change of [{to:second.to+1},{id:'gone'},{text:'new'}])
    expect(()=>translationCue({...doc,cues:[first,{...second,...change}]},brief,'hello','new')).toThrow(/source cue changed/)
})

it('clips detached timing only at the project end and requires a complete millisecond',()=>{
  const start=FRAME_LIMIT-48
  expect(translationCue(doc,{...job,start},'Goodbye','end').cue).toMatchObject({from:start,to:FRAME_LIMIT})
  expect(()=>translationCue(doc,{...job,start:start+1},'Bye','late')).toThrow(/at least 1 ms/)
})

it('enforces actual cue and document budgets during review without modifying the source',()=>{
  for(const text of [' ','First\n\nSecond','ab\x7f','a'.repeat(2001)])
    expect(()=>translationCue(doc,job,text,'new')).toThrow()
  const many={id:doc.id,cues:Array.from({length:512},(_,i)=>({...first,id:'c'+i}))}
  expect(()=>translationCue(many,job,'New','new')).toThrow(/512/)
  const long={id:doc.id,cues:many.cues.slice(0,48).map(c=>({...c,text:'a'.repeat(2000)}))}
  expect(()=>translationCue(long,job,'New','new')).toThrow(/96,000/)
  expect(()=>translationCue(doc,{...job,project:'other'},'New','new')).toThrow(/project/)
})

import {expect,it} from 'vitest'
import {addTake,blank,diskCopy,RATE,type Session} from '../session'
import {reviewTake,type Cue} from './cues'
import {deliverySource,deliveryPhrases,forgetDrafts,lineKey,localDrafts,readMarks,replaceMarks,serializeMarks,type Marks} from './deliveryDraft'

const source=addTake(blank(),'take','recording',0,RATE*3)
const raw=source.tracks[0].clips[0]
const original:Cue={id:'first',text:'Ada, Ada! Ada.',from:12000,to:84000,line:{speaker:'Speaker',language:'en-US'}}
const cue:Cue={...original,take:reviewTake(original,raw)}
const doc:Session={...source,cues:[cue,{...original,id:'other',text:'Another line'}]}
const voice=()=>new Float32Array(3*RATE).fill(.125)
const media=new Map([['take',[voice()]]])
const check=(line=cue,project=doc,takes=media)=>deliverySource(project,line,takes,new AbortController().signal)
const mark=(frame:number,spelling='',phrase=false)=>({frame,spelling,phrase})
const complete=[mark(0),mark(18001,'Ay-da',true),mark(28000)]

it('binds exactly the reviewed passage and checks each speaker and occurrence separately',async()=>{
  const line=await check()
  expect(line.overlaps).toBe(1)
  expect(line.words.map(w=>w.occurrence)).toEqual([1,2,3])
  const encoded=serializeMarks(line,complete)
  expect(encoded).not.toMatch(/Ada|Speaker|Another line|en-US|recording/)
  expect(readMarks(line,encoded)).toEqual(complete)
  expect(deliveryPhrases(line,complete)).toEqual([
    {start:12000,end:30001,text:'Ada,',spoken:'Ada,'},
    {start:30001,end:84000,text:'Ada! Ada.',spoken:'Ay-da! Ada.'},
  ])
  const spare=voice()
  spare[11999]=.25
  spare[84000]=.5
  const disk=new Map([['take',diskCopy([spare])]])
  expect((await deliverySource(doc,cue,disk,new AbortController().signal)).fingerprint).toEqual(line.fingerprint)
  spare[12000]=.75
  const altered=await check(cue,doc,new Map([['take',[spare]]]))
  expect(()=>readMarks(altered,encoded)).toThrow('changed')
  for(const next of [{...cue,text:'Ada, Ava! Ada.'},{...cue,line:{speaker:'Guest',language:'en'}}]){
    const stale=await check(next,{...doc,cues:[next]})
    expect(()=>readMarks(stale,encoded)).toThrow('changed')
  }
})

it('discards silence before a late recording from its bounds, distinguishes replacement takes and rejects unsupported sources',async()=>{
  const alt={...raw,id:'second',asset:'another',start:24000,length:48000}
  const later={...cue,take:reviewTake(cue,alt)}
  const newDoc={...doc,tracks:[{...doc.tracks[0],clips:[raw,alt]}],cues:[later]}
  const next=await check(later,newDoc,new Map([['another',[voice()]]]))
  expect([next.from,next.to]).toEqual([24000,72000])
  expect(next.fingerprint).not.toBe((await check()).fingerprint)
  await expect(check(later,newDoc)).rejects.toThrow('missing')
  await expect(check({...cue})).rejects.toThrow('changed')
  const bad={...cue,line:{speaker:'Speaker',language:'fr'}}
  await expect(check(bad,{...doc,cues:[bad]})).rejects.toThrow('English')
  const stop=new AbortController()
  stop.abort()
  await expect(deliverySource(doc,cue,media,stop.signal)).rejects.toMatchObject({name:'AbortError'})
  const broken=voice()
  broken[12001]=NaN
  await expect(check(cue,doc,new Map([['take',[broken]]]))).rejects.toThrow('Invalid')
})

it('keeps incomplete word drafts without inventing phrase timings or accepting ambiguous and unsafe edits',async()=>{
  const line=await check()
  const marks=[mark(1),null,mark(3)]
  expect(readMarks(line,serializeMarks(line,marks))).toEqual(marks)
  expect(()=>deliveryPhrases(line,marks)).toThrow('each word')
  expect(serializeMarks(line,[null,null,null])).toBeNull()
  for(const bad of [[mark(-1),null,null],[mark(.1),null,null],[null,null,mark(72000)],[null,mark(1),mark(1)],
    [mark(3),null,mark(2)],[mark(1,'',true),null,null],[null,mark(1,'<b>'),null],[mark(1),mark(3)]])
    expect(()=>serializeMarks(line,bad as Marks)).toThrow()
  for(const bad of ['{','x'.repeat(24577),JSON.stringify({fingerprint:line.fingerprint,marks,extra:1})])
    expect(()=>readMarks(line,bad)).toThrow()
  expect(cue.take).toEqual(reviewTake(original,raw))
})

it('rejects stale saves, undo and erasure and clears only local drafts across projects',()=>{
  const data=new Map<string,string>()
  const storage={get length(){return data.size},key:(i:number)=>[...data.keys()][i]??null,
    getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)} as unknown as Storage
  storage.setItem('openstudio.reference.v1.a','picture')
  const key=lineKey(doc,cue)
  const other=lineKey({...doc,id:'other'},cue)
  replaceMarks(storage,key,null,'first')
  const captured=localDrafts(storage)
  replaceMarks(storage,other,null,'second')
  expect(()=>forgetDrafts(storage,captured)).toThrow('list changed')
  const latest=localDrafts(storage)
  replaceMarks(storage,key,'first','later')
  expect(()=>replaceMarks(storage,key,'first',null)).toThrow('changed')
  expect(()=>replaceMarks(storage,key,'first','stale')).toThrow('changed')
  expect(()=>forgetDrafts(storage,latest)).toThrow('list changed')
  expect(storage.length).toBe(3)
  forgetDrafts(storage,localDrafts(storage))
  expect([...data]).toEqual([['openstudio.reference.v1.a','picture']])
})

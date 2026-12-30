import {expect,it} from 'vitest'
import {desktopDialogue,readDialogueReturn,archiveAsync,unpack} from '../archive'
import {addTake,blank,RATE,readFrames,type Session,type Media} from '../session'
import {reviewTake,type Cue} from './cues'
import {approveSelections} from './dialogueReview'
import {planDialogueReturn,createDialogueReturn} from './dialogueReturn'

function source(){
  const doc=addTake(addTake(blank(),'voice','First',9000,RATE-9000),'alternate','Second',0,RATE)
  const cue:Cue={id:'cue',from:0,to:RATE,text:'Private line',line:{speaker:'Reader',language:'es'}}
  doc.cues=[cue]
  const original=doc.tracks[0].clips[0]
  doc.cues=approveSelections(doc,[{cue,take:reviewTake(cue,doc.tracks[1].clips[0])}])
  doc.cues=approveSelections(doc,[{cue:doc.cues[0],take:reviewTake(doc.cues[0],original)}])
  const a=new Float32Array(RATE).fill(.125),b=new Float32Array(RATE).fill(-.25)
  const media:Media=new Map([['voice',[a]],['alternate',[b]]])
  const zip=(alternates=true)=>desktopDialogue(doc,media,'permission','Approved by reader',undefined,alternates)
  return {doc,media,zip}
}
async function data(file:Blob){
  const bytes=Buffer.from(await file.arrayBuffer())
  const start=30+bytes.readUInt16LE(26)
  return JSON.parse(bytes.toString('utf8',start,start+bytes.readUInt32LE(18)))
}
const native=(d:unknown)=>new Blob([JSON.stringify(d)])
it('preserves character, line, take and voice IDs across exports and changing which take is approved',async()=>{
  const {doc,zip}=source()
  const original=await readDialogueReturn(await zip())
  const primary=await readDialogueReturn(await zip(false))
  const first=original.lines[0]
  expect(primary.lines[0].takes).toEqual([first.takes[0]])
  expect(first.takes.map(t=>t.accepted)).toEqual([true,false])
  const cue=doc.cues![0]
  doc.cues=approveSelections(doc,[{cue,take:cue.alternates![0]}])
  const other=await readDialogueReturn(await zip())
  expect(other.id).not.toBe(original.id)
  expect(other.lines[0].id).toBe(first.id)
  expect(other.lines[0].characterId).toBe(first.characterId)
  expect(other.lines[0].takes.map(t=>[t.id,t.voiceId])).toEqual(first.takes.map(t=>[t.id,t.voiceId]).reverse())
})

it('copies just the selected recordings, keeps leading silence and preserves the current session across return and ZIP reload',async()=>{
  const {doc,media,zip}=source()
  const original=await zip()
  const d=await data(original)
  const line=d.productionDocument.cues[0]
  line.text='Revised line'
  d.productionDocument.characters[0].name='Updated speaker'
  line.dialogue.language='de'
  line.start=.25;line.end=1.25
  const bank=await readDialogueReturn(original,native(d))
  expect(bank.lines[0].takes.map(t=>t.accepted)).toEqual([false,false])
  const target:Session={...doc,notes:'Retain me'}
  const old=structuredClone(target)
  const [first,other]=bank.lines[0].takes
  const plan=planDialogueReturn(target,media,bank,[first.id])
  expect(()=>createDialogueReturn(target,media,plan,false)).toThrow('permission')
  expect(()=>createDialogueReturn({...target},media,plan,true)).toThrow('changed')
  expect(()=>createDialogueReturn(target,new Map(media),plan,true)).toThrow('changed')
  expect(()=>planDialogueReturn(target,media,bank,[other.id,other.id])).toThrow('once')
  expect(()=>planDialogueReturn(target,media,bank,['unknown'])).toThrow('missing')
  const result=createDialogueReturn(target,media,plan,true)
  expect(result.ids).toHaveLength(1)
  expect(result.media.size).toBe(media.size+1)
  expect(result.doc.cues).toHaveLength(2)
  expect(result.doc.cues![0]).toBe(target.cues![0])
  expect(result.doc.cues![1]).toMatchObject({text:'Revised line',from:12000,to:60000,line:{language:'de',speaker:'Updated speaker'}})
  expect(result.doc.cues![1].take).toBeUndefined()
  expect(result.doc.notes).toContain('Retain me')
  expect(result.doc.notes).toContain('permission · Approved by reader')
  const restored=await unpack(await archiveAsync(result.doc,result.media))
  const row=restored.doc.tracks.at(-1)!
  expect(row.muted).toBe(true)
  expect(restored.doc.cues![1].take).toBeUndefined()
  const clip=row.clips[0]
  expect(clip.start).toBe(12000)
  expect([...(await readFrames(restored.media.get(clip.asset)!,8999,2))[0]]).toEqual([0,.125])
  expect(target).toEqual(old)
})

it('discloses desktop-only dialogue edits before copying and keeps their private values out of the return',async()=>{
  const {zip}=source()
  const original=await zip()
  const d=await data(original)
  const line=d.productionDocument.cues[0]
  const voiceHash='d'.repeat(64)
  line.dialogue.direction='Private line instruction'
  line.dialogue.takes[0].manualWordTiming={version:1,sourceSha256:voiceHash,sourceSampleRate:RATE,
    sourceStartFrame:0,sourceFrameCount:RATE,text:line.text,characterId:line.dialogue.characterId,
    language:line.dialogue.language,starts:[0,.3]}
  const edited=native(d)
  expect((await readDialogueReturn(original)).desktopOnly).toEqual([])
  const bank=await readDialogueReturn(original,edited)
  expect(bank.desktopOnly).toEqual(['line direction and notes','word timing'])
  const doc=blank(),media:Media=new Map()
  const plan=planDialogueReturn(doc,media,bank,[bank.lines[0].takes[0].id])
  const result=createDialogueReturn(doc,media,plan,true)
  expect(result.doc.cues![0].text).toBe(line.text)
  for(const value of [JSON.stringify(bank),JSON.stringify(result.doc)]){
    expect(value).not.toContain(line.dialogue.direction)
    expect(value).not.toContain(voiceHash)
  }
  expect(await edited.text()).toBe(JSON.stringify(d))
})

it('retains the original native choice only as a hint and safely bounds trims and credits',async()=>{
  const {zip}=source()
  const file=await zip()
  const d=await data(file)
  const take=d.productionDocument.cues[0].dialogue.takes[1]
  take.offset=123/RATE
  take.duration=24000/RATE
  for(const v of d.productionDocument.voices)v.filePath='C:\\User\\Documents\\'+v.filePath.replaceAll('/','\\')
  const bank=await readDialogueReturn(file,native(d))
  const target=blank(),media=new Map()
  const ids=bank.lines[0].takes.map(t=>t.id)
  const plan=planDialogueReturn(target,media,bank,ids)
  const result=createDialogueReturn(target,media,plan,true)
  expect(result.doc.tracks.map(t=>t.muted)).toEqual([true,true])
  expect(result.doc.tracks[1].clips[0]).toMatchObject({length:24000,offset:123})
  expect(result.doc.cues![0]).not.toHaveProperty('take')
  expect(JSON.stringify(result.doc)).not.toContain('Documents')
  const many=Array.from({length:48},(_,i)=>({id:'letter'+i,text:'a'.repeat(2000),from:0,to:100}))
  expect(()=>planDialogueReturn({...target,cues:many},media,bank,ids)).toThrow('96,000')
  expect(()=>planDialogueReturn({...target,notes:'x'.repeat(4096)},media,bank,ids)).toThrow('Project notes')
  expect(()=>planDialogueReturn({...target,tracks:Array(31).fill(result.doc.tracks[0])},media,bank,ids)).toThrow('muted dialogue')
})

it('refuses foreign, stale, synthetic, out-of-window, traversal and ambiguous sources before creating a plan',async()=>{
  const {zip}=source(),file=await zip()
  await expect(readDialogueReturn(file,native(await data(await zip())))).rejects.toThrow('different')
  for(const fail of ['path','url','wrong','voice','id','trim','rights','note','missing','synthetic','invalid']){
    const d=await data(file)
    const v=d.productionDocument.voices[0],t=d.productionDocument.cues[0].dialogue.takes[0]
    if(fail==='path')v.filePath='/private/../'+v.filePath
    if(fail==='url')v.filePath='https://invalid.test/'+v.filePath
    if(fail==='wrong')v.filePath=d.productionDocument.voices[1].filePath
    if(fail==='voice')t.voiceId=d.productionDocument.voices[1].id
    if(fail==='id')t.id='new-identity'
    if(fail==='trim')t.offset=1/RATE
    if(fail==='rights')v.rights='self'
    if(fail==='note')v.evidence='Modified'
    if(fail==='missing')d.productionDocument.voices=[]
    if(fail==='synthetic')v.rights='synthetic'
    if(fail==='invalid')d.productionDocument.cues[0].start=-1
    await expect(readDialogueReturn(file,native(d)),fail).rejects.toThrow()
  }
})

it('rejects CRC corruption, cancelled reads and ordinary project ZIPs',async()=>{
  const {zip,doc,media}=source()
  const file=await zip()
  const bytes=Buffer.from(await file.arrayBuffer())
  bytes[bytes.readUInt32LE(bytes.length-6)-1]^=1
  await expect(readDialogueReturn(new Blob([Uint8Array.from(bytes)]))).rejects.toThrow()
  await expect(readDialogueReturn(await archiveAsync(doc,media))).rejects.toThrow()
  await expect(readDialogueReturn(file,undefined,AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
})

it('keeps two edited lines with the same source clip independent and rejects cross-line take swaps',async()=>{
  const {doc,zip}=source()
  const second:Cue={id:'other',from:12000,to:36000,text:'Second line',line:{speaker:'Reader',language:'es'}}
  doc.cues=[...doc.cues!,second]
  doc.cues=approveSelections(doc,[{cue:second,take:reviewTake(second,doc.tracks[0].clips[0])}])
  const file=await zip()
  const changed=await data(file)
  const [first,last]=changed.productionDocument.cues
  const a=first.dialogue.takes[0],b=last.dialogue.takes[0]
  expect(a.voiceId).not.toBe(b.voiceId)
  // Reordering and retiming on the desktop retain the voice-to-line mapping.
  changed.productionDocument.cues.reverse()
  first.start=.75
  first.end=1.75
  const sess=blank(),media:Media=new Map()
  const copy=async()=>{
    const bank=await readDialogueReturn(file,native(changed))
    expect(bank.lines.map(line=>line.cue.text)).toEqual(['Second line','Private line'])
    return createDialogueReturn(sess,media,planDialogueReturn(sess,media,bank,[a.id,b.id]),true)
  }
  const joined=await copy()
  expect(joined.doc.tracks).toHaveLength(1)
  const row=joined.doc.tracks[0]
  expect(row.muted).toBe(true)
  expect(row.clips.map(c=>[c.start,c.length])).toEqual([[12000,24000],[36000,48000]])
  const sample=async(i:number)=>(await readFrames(joined.media.get(row.clips[i].asset)!,0,1))[0][0]
  expect(await sample(0)).toBe(.125)
  expect(await sample(1)).toBe(0)
  expect(joined.doc.cues!.every(c=>!c.take&&!c.alternates)).toBe(true)
  // Even a one-frame overlap requires a separate, muted lane.
  first.start-=1/RATE
  const overlap=await copy()
  expect(overlap.doc.tracks.map(t=>[t.muted,t.clips[0].start])).toEqual([[true,12000],[true,35999]])
  // Both IDs and recordings belong to the archive, but the wrong script lines.
  first.dialogue.takes[0]=b
  last.dialogue.takes[0]=a
  first.dialogue.accepted.takeId=b.id;first.voiceId=b.voiceId
  last.dialogue.accepted.takeId=a.id;last.voiceId=a.voiceId
  await expect(readDialogueReturn(file,native(changed))).rejects.toThrow('source changed')
  expect(sess.tracks).toHaveLength(0)
  expect(media.size).toBe(0)
})

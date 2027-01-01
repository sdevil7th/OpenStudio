import {expect,it} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {addTake,blank,diskCopy,RATE,readFrames,TRACK_LIMIT,type Media} from '../session'
import {createStereoTakes,micPreviewGain,planStereo,stereoSources,type StereoMapping} from './dialogueChannels'
import {approveSelections} from './dialogueReview'
import {reviewTake,reviewedClip} from './cues'
import {dialogueCopy} from './approvedDialogue'

function setup(disk=false){
  const doc=addTake(blank(),'source','Microphones',11,2*RATE)
  const clip=doc.tracks[0].clips[0]
  clip.offset=703
  const anchor=123
  doc.cues=[
    {id:'a',from:anchor+30,to:anchor+RATE-70,text:'Hello',line:{speaker:'Actor A',language:'en'}},
    {id:'b',from:anchor+RATE/2,to:anchor+RATE*2,text:'Hi',line:{speaker:'Actor B',language:'en'}}]
  const channels=Array.from({length:2},()=>new Float32Array(2*RATE+clip.offset+1))
  channels[0][clip.offset+30]=.1
  channels[1][clip.offset+30]=-.25
  channels[0][clip.offset+RATE/2]=.5
  channels[1][clip.offset+RATE/2]=-.3
  channels[0][clip.offset+2*RATE-1]=.75
  channels[0][clip.offset+2*RATE]=.8
  const media:Media=new Map([['source',disk?diskCopy(channels):channels]])
  const mapping:StereoMapping={first:'a',second:'b',clip:clip.id,anchor,channel:1}
  return {doc,media,clip,mapping,channels}
}

for(const disk of [true,false])it('isolates reversed microphones on retained '+(disk?'disk':'resident')+' slices and carries only reviewed lines to desktop',async()=>{
  const {doc,media,mapping,clip}=setup(disk)
  const plan=planStereo(doc,media,mapping)
  const next=createStereoTakes(doc,media,plan,true)
  expect(next.ids).toHaveLength(2)
  expect(next.doc.cues).toBe(doc.cues)
  expect(next.doc.tracks[0].clips[0]).toBe(clip)
  expect(doc.tracks).toHaveLength(1)
  expect(media.size).toBe(1)
  const restored=await unpack(await archiveAsync(next.doc,next.media))
  const [,a,b]=restored.doc.tracks
  expect(a.muted&&b.muted).toBe(true)
  const first=a.clips[0],second=b.clips[0]
  expect(first.groupId).toBeTruthy()
  expect(first.groupId).toBe(second.groupId)
  expect(first).toMatchObject({start:153,offset:0,length:RATE-100})
  expect(second).toMatchObject({start:123+RATE/2,offset:0,length:RATE*1.5})
  const sample=async(c:typeof clip)=>(await readFrames(restored.media.get(c.asset)!,0,c.length))
  const left=await sample(second),right=await sample(first)
  expect(left).toHaveLength(1)
  expect(right).toHaveLength(1)
  expect(right[0][0]).toBe(-.25)
  expect(left[0][0]).toBe(.5)
  expect(left[0].at(-1)).toBe(.75)
  expect(()=>dialogueCopy(restored.doc,restored.media,'self','Synthetic test')).toThrow(/Approve/)
  const cue=restored.doc.cues![0]
  const cues=approveSelections(restored.doc,[{cue,take:reviewTake(cue,first)}])
  const approved={...restored.doc,cues}
  expect(reviewedClip(cues[0],approved)).toBe(first)
  expect(reviewedClip(cues[1],approved)).toBeUndefined()
  const {files}=dialogueCopy(approved,restored.media,'self','Synthetic test')
  expect(files.size).toBe(1)
  expect((await readFrames([...files.values()][0],0,1))[0][0]).toBe(-.25)
})

it('rejects a missing or shared speaker, non-overlap, partial windows, invalid routing and limits',()=>{
  const {doc,media,mapping}=setup()
  const [first,second]=doc.cues!
  const make=(patch:Partial<typeof second>)=>planStereo({...doc,cues:[first,{...second,...patch}]},media,mapping)
  for(const patch of [{line:undefined},{line:first.line},{from:first.to},{to:second.from+23999},{to:second.to+1}])
    expect(()=>make(patch)).toThrow()
  for(const patch of [{anchor:-1},{anchor:NaN},{anchor:.5},{anchor:mapping.anchor+31},{channel:2},{clip:'deleted'}])
    expect(()=>planStereo(doc,media,{...mapping,...patch} as StereoMapping)).toThrow()
  const empty=Array.from({length:TRACK_LIMIT-2},(_,i)=>({...doc.tracks[0],id:String(i),clips:[]}))
  expect(()=>planStereo({...doc,tracks:[...doc.tracks,...empty]},media,mapping)).toThrow(/two tracks/)
})

it('refuses unconfirmed, changed, locked, mono or desktop-only sources and leaves old approvals untouched',()=>{
  const {doc,media,mapping,clip,channels}=setup()
  const plan=planStereo(doc,media,mapping)
  expect(()=>createStereoTakes(doc,media,plan,false)).toThrow(/Confirm/)
  expect(()=>createStereoTakes({...doc},media,plan,true)).toThrow(/changed/)
  const mono:Media=new Map([['source',[channels[0]]]])
  expect(stereoSources(doc,mono)).toEqual([])
  expect(()=>planStereo(doc,mono,mapping)).toThrow(/stereo/)
  media.set('source',channels.slice().reverse())
  expect(()=>createStereoTakes(doc,media,plan,true)).toThrow(/changed/)
  clip.locked=true
  expect(()=>planStereo(doc,media,mapping)).toThrow(/unlocked/)
  delete clip.locked
  doc.desktop={trackId:doc.tracks[0].id,projectHash:'0'.repeat(64),version:1}
  expect(()=>planStereo(doc,media,mapping)).toThrow(/reference/)
})

it('keeps audition peaks bounded and rejects invalid samples without editing the original',()=>{
  const raw=Float32Array.of(.01,4,-8)
  expect(micPreviewGain(raw)).toBe(.35/8)
  expect(raw[2]).toBe(-8)
  expect(micPreviewGain(Float32Array.of(0,.2))).toBe(.35)
  for(const invalid of [NaN,Infinity,-Infinity])expect(()=>micPreviewGain(Float32Array.of(invalid))).toThrow(/Invalid/)
})

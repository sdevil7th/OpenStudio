import {it,expect} from 'vitest'
import {addTake,blank,diskCopy,RATE,type Media} from '../session'
import {archive,unpack} from '../archive'
import {parseDialogueCsv} from '../../src/utils/dialogueCsv'
import {checkCues,reviewedClip,reviewTake} from './cues'
import {prepareDialogue,approveSelections,approvedCsv,desktopLines} from './dialogueReview'

function session(){
  const doc=addTake(addTake(blank(),'one','Line',0,RATE),'two','Second',0,RATE)
  const cues=desktopLines('speaker,start,end,source,language\nA,0.00002,0.5,"Line, one",en\nB,0.5,1,"Then ""two""",en')
  const media=new Map(['one','two'].map(id=>[id,[new Float32Array(RATE)]]))
  doc.cues=approveSelections({...doc,cues},cues.map(cue=>({cue,take:reviewTake(cue,doc.tracks[0].clips[0])})))
  return {doc,media}
}
it('recalls approved alternates after archive and emits a frame-exact desktop script',async()=>{
  const {doc,media}=session()
  const cue=doc.cues![0]
  doc.cues=approveSelections(doc,[{cue,take:reviewTake(cue,doc.tracks[1].clips[0])}])
  const next=(await unpack(archive(doc,media))).doc
  const line=next.cues![0]
  expect(reviewedClip(line,next)?.name).toBe('Second')
  expect(reviewedClip(line,next,line.alternates![0])?.name).toBe('Line')
  const csv=approvedCsv(next)
  const script=parseDialogueCsv(csv)
  expect(script[0]).toMatchObject({speaker:'A',source:'Line, one',language:'en'})
  expect(script[1].source).toBe('Then "two"')
  expect(desktopLines(csv)[0].from).toBe(1)
  expect(()=>checkCues([{...line,alternates:[line.take]}])).toThrow(/Duplicate/)
})
it('invalidates placement, start, trim and file edits before any batch write or approved timing export',()=>{
  for(const edit of [{start:1},{length:RATE-1},{asset:'replaced'},{offset:1}]){
    const {doc}=session()
    const clip=doc.tracks[0].clips[0]
    const cue=doc.cues![0]
    const take=reviewTake(cue,clip)
    Object.assign(clip,edit)
    expect(reviewedClip(cue,doc)).toBeUndefined()
    expect(()=>approveSelections(doc,[{cue,take}])).toThrow(/changed/)
    expect(()=>approvedCsv(doc)).toThrow(/Review/)
  }
})
it('blocks spreadsheet formulas and malformed speaker information',()=>{
  const {doc}=session()
  doc.cues![0].text='=A1'
  expect(()=>approvedCsv(doc)).toThrow(/spreadsheet/)
  doc.cues![0].line!.language='123'
  expect(()=>checkCues(doc.cues)).toThrow(/speaker/)
})

it('exports only approved voice windows, validates approval identity and preserves a late entrance',async()=>{
  const {dialogueCopy}=await import('./approvedDialogue')
  const {readFrames,framesOf}=await import('../session')
  const {parseValidatedProject}=await import('../../src/utils/projectValidation')
  const {parseProductionDocument}=await import('../../src/utils/productionDocument')
  const {acceptanceMatches}=await import('../../src/utils/dialogue')
  const {doc,media}=session()
  const source=media.get('one')![0]
  source[0]=.75
  source[1]=.125
  source[24000]=.25
  media.get('two')![0].fill(.5)
  const build=()=>dialogueCopy(doc,media,'self','Local voice recording')
  const {project,files}=build()
  const result=parseValidatedProject(project.json)
  const production=parseProductionDocument(result.productionDocument)
  expect(production.cues.map(c=>acceptanceMatches(c,c.dialogue!))).toEqual([true,true])
  expect(production.cues[0].dialogue?.language).toBe('en')
  expect(production.voices.every(v=>files.has(v.filePath))).toBe(true)
  const [a,b]=Array.from(files.values())
  expect([framesOf(a),framesOf(b)]).toEqual([23999,24000])
  expect((await readFrames(a,0,1))[0][0]).toBe(.125)
  expect((await readFrames(b,0,1))[0][0]).toBe(.25)
  expect(result.tracks[0].muted).toBe(true)
  expect(()=>dialogueCopy(doc,media,'self',' ')).toThrow(/provenance/)
  const clip=doc.tracks[0].clips[0]
  clip.start=12000
  expect(build).toThrow(/changed/)
  const cue=doc.cues![0]
  doc.cues=[{...cue,take:reviewTake(cue,clip)}]
  const late=Array.from(build().files.values())[0]
  expect(framesOf(late)).toBe(23999)
  expect([...(await readFrames(late,11998,3))[0]]).toEqual([0,.75,.125])
})

it('transfers alternate windows only by request and keeps exactly one approved performance on the backup track',async()=>{
  const {dialogueCopy}=await import('./approvedDialogue')
  const {parseValidatedProject}=await import('../../src/utils/projectValidation')
  const {parseProductionDocument}=await import('../../src/utils/productionDocument')
  const {acceptanceMatches}=await import('../../src/utils/dialogue')
  const {framesOf}=await import('../session')
  const {doc,media}=session()
  const cue=doc.cues![0]
  doc.cues=approveSelections(doc,[{cue,take:reviewTake(cue,doc.tracks[1].clips[0])}]).slice(0,1)
  const build=(include?:boolean)=>dialogueCopy(doc,media,'permission','Private take consent',include)
  expect(build().files.size).toBe(1)
  const {project,files}=build(true)
  expect([...files.values()].map(framesOf)).toEqual([23999,23999])
  const result=parseValidatedProject(project.json)
  const production=parseProductionDocument(result.productionDocument)
  const line=production.cues[0]
  expect(line.dialogue?.takes).toHaveLength(2)
  expect(line.dialogue?.accepted?.takeId).toBe(line.dialogue?.takes[0].id)
  expect(acceptanceMatches(line,line.dialogue!)).toBe(true)
  expect(result.tracks[0].clips).toHaveLength(1)
  doc.tracks[0].clips[0].start=3
  expect(()=>build(true)).toThrow(/Review changed/)
  expect(build().files.size).toBe(1)
})

it('edits just one overlapping speaker and clears that take bank before ZIP recall and renewed desktop approval',async()=>{
  const {doc,media}=session()
  const {editCue}=await import('./cues')
  const {dialogueCopy}=await import('./approvedDialogue')
  const {parseProductionDocument}=await import('../../src/utils/productionDocument')
  const line=doc.cues![0]
  doc.cues=approveSelections(doc,[{cue:line,take:reviewTake(line,doc.tracks[1].clips[0])}])
  const before=doc.cues
  const approved=before[0]
  const competing={...approved,id:'same-start',line:{speaker:'B',language:'en'}}
  const list=[approved,competing,before[1]]
  const fields={from:approved.from,to:approved.to,text:approved.text,speaker:'A',language:'en'}
  expect(()=>editCue(list,approved.id,fields)).toThrow(/already/)
  expect(()=>editCue(list,approved.id,{...fields,language:'1'})).toThrow(/language code/)
  expect(()=>editCue(list,approved.id,{...fields,speaker:'X'.repeat(201)})).toThrow(/speaker/)
  expect(()=>editCue(list,'missing',fields)).toThrow(/selected cue/)
  const changed=editCue(list,approved.id,{...fields,speaker:'New speaker',language:'hi-IN'})
  expect(changed[0].id).toBe(approved.id)
  expect(changed[0].take).toBeUndefined()
  expect(changed[0].alternates).toBeUndefined()
  expect(changed[1]).toBe(competing)
  expect(list[0].alternates).toHaveLength(1)
  const next=(await unpack(archive({...doc,cues:changed},media))).doc
  const cue=next.cues![0]
  expect(cue.line).toEqual({speaker:'New speaker',language:'hi-IN'})
  const decision={cue,take:reviewTake(cue,next.tracks[0].clips[0])}
  expect(()=>approveSelections(next,[decision,decision])).toThrow(/one take per line/)
  next.cues=approveSelections(next,[decision])
  const {project}=dialogueCopy(next,media,'permission','Private synthetic check')
  const result=parseProductionDocument(project.data.productionDocument)
  const first=result.cues[0].dialogue!
  expect(first.accepted?.language).toBe('hi-IN')
  expect(result.characters?.find(c=>c.id===first.characterId)?.name).toBe('New speaker')
})

it('reviews the same trimmed recording window and late or early edges the desktop copy uses',async()=>{
  const {takeDescription}=await import('./dialogueReview')
  const {doc}=session()
  const cue={...doc.cues![0],from:0,to:RATE}
  const clip={...doc.tracks[0].clips[0],start:12000,length:24000,offset:6000}
  expect(takeDescription(cue,clip)).toBe('Source 0.125–0.625 s · Leading silence 0.25 s · Ends 0.25 s early')
  expect(takeDescription({...cue,from:24000,to:36000},clip)).toBe('Source 0.375–0.625 s')
})

it('compares only both retained cue windows with shared headroom, exact padding and no source mutation',async()=>{
  const {doc}=session()
  const a={...doc.tracks[0].clips[0],start:3,length:4,offset:1}
  const b={...doc.tracks[1].clips[0],start:0,length:5,offset:2}
  const cue={...doc.cues![0],from:2,to:8}
  const raw=new Float32Array([99,1,2,-1,-2,98])
  const media:Media=new Map()
  media.set('one',[raw])
  media.set('two',diskCopy([new Float32Array([8,8,8,8,-.5,.5,0,8]),new Float32Array([8,8,8,8,0,1,-2,8])]))
  const {sound,other}=await prepareDialogue(media,cue,a,b)
  expect(sound).toEqual([new Float32Array([0,.175,.35,-.175,-.35,0])])
  expect(other).toEqual([new Float32Array([-.0875,.0875,0,0,0,0]),new Float32Array([0,.175,-.35,0,0,0])])
  expect(Array.from(raw)).toEqual([99,1,2,-1,-2,98])
  expect((await prepareDialogue(media,cue,a,a)).other).toBeUndefined()
  await expect(prepareDialogue(media,cue,b,undefined,AbortSignal.abort())).rejects.toThrow()
  await expect(prepareDialogue(media,{...cue,to:cue.from+RATE*20+1},a)).rejects.toThrow(/20 seconds/)
  await expect(prepareDialogue(media,cue,a,{...b,asset:'unknown'})).rejects.toThrow(/Missing/)
  await expect(prepareDialogue(media,cue,{...a,offset:8})).rejects.toThrow()
  raw[2]=NaN
  await expect(prepareDialogue(media,cue,b,a)).rejects.toThrow(/Invalid dialogue/)
})

it('keeps sample-exact late entrances, approved media and alternates in the final second of a 30-minute desktop handoff',async()=>{
  const {FRAME_LIMIT}=await import('../session')
  const {desktopDialogue}=await import('../archive')
  const {WAV_HEADER,crc32}=await import('../stream/containers')
  const {parseValidatedProject}=await import('../../src/utils/projectValidation')
  const {parseProductionDocument}=await import('../../src/utils/productionDocument')
  const {acceptanceMatches}=await import('../../src/utils/dialogue')
  const {doc,media}=session()
  const from=FRAME_LIMIT-RATE+19,to=FRAME_LIMIT-1
  const cue={id:'late',text:'Final line',from,to,line:{speaker:'Actor',language:'hi-IN'}}
  doc.cues=[cue]
  const first=doc.tracks[0].clips[0],alternate=doc.tracks[1].clips[0]
  Object.assign(first,{start:from+17,offset:22,length:RATE-76})
  alternate.start=from-21
  const a=media.get('one')![0],b=media.get('two')![0]
  a[21]=.75;a[22]=.125;a[22+first.length-1]=-.125;a[22+first.length]=-.75
  b[20]=.5;b[21]=-.25;b[RATE-1]=.25
  doc.cues=approveSelections(doc,[{cue,take:reviewTake(cue,alternate)}])
  doc.cues=approveSelections(doc,[{cue:doc.cues[0],take:reviewTake(cue,first)}])
  const restored=await unpack(archive(doc,media))
  expect(desktopLines(approvedCsv(restored.doc))[0]).toMatchObject({from,to})
  const result=await desktopDialogue(restored.doc,restored.media,'permission','Synthetic test',undefined,true)
  const zip=Buffer.from(await result.arrayBuffer())
  let at=0
  function entry(){
    expect(zip.readUInt32LE(at)).toBe(0x04034b50)
    const start=at+30+zip.readUInt16LE(at+26)
    const name=zip.toString('utf8',at+30,start)
    const payload=zip.subarray(start,start+zip.readUInt32LE(at+18))
    expect(crc32(payload)).toBe(zip.readUInt32LE(at+14))
    at=start+payload.length
    return {name,payload}
  }
  const descriptor=entry(),approved=entry(),other=entry()
  expect(zip.readUInt32LE(at)).toBe(0x02014b50)
  expect(descriptor.name).toBe('Approved-dialogue.osproj')
  const project=parseValidatedProject(descriptor.payload.toString())
  const data=parseProductionDocument(project.productionDocument)
  const line=data.cues[0]
  expect(Math.round(line.start*RATE)).toBe(from)
  expect(Math.round(line.end*RATE)).toBe(to)
  expect(acceptanceMatches(line,line.dialogue!)).toBe(true)
  expect(data.voices.map(v=>v.filePath)).toEqual([approved.name,other.name])
  expect(project.tracks[0]).toMatchObject({muted:true,clips:[{
    startTime:from/RATE,duration:(17+first.length)/RATE,offset:0,filePath:approved.name,
  }]})
  expect(approved.payload.length).toBe(WAV_HEADER+4*(17+first.length))
  expect(approved.payload.subarray(WAV_HEADER,WAV_HEADER+17*4).every(n=>n===0)).toBe(true)
  expect(approved.payload.readFloatLE(WAV_HEADER+17*4)).toBe(.125)
  expect(approved.payload.readFloatLE(approved.payload.length-4)).toBe(-.125)
  expect(other.payload.length).toBe(WAV_HEADER+4*(RATE-21))
  expect(other.payload.readFloatLE(WAV_HEADER)).toBe(-.25)
  expect(other.payload.readFloatLE(other.payload.length-4)).toBe(.25)
})

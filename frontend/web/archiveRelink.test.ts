import { describe, expect, it } from 'vitest'
import { archive, archiveAsync, editableArchive, ArchiveRelink, desktopArrangement, openSession, reviewSession, unpack } from './archive'
import { parseValidatedProject } from '../src/utils/projectValidation'
import { emptyBank } from './instruments/padSchema'
import { rackDefaults } from './process/rack'
import { addTake, blank, edit, readFrames, uid, type Media } from './session'
import { reviewTake } from './shell/cues'
import { crc32, storedZip, waveHeader } from './stream/containers'

const a='media/take-A.wav', b='media/take-B.wav'
function fixture() {
  const media:Media=new Map([
    ['A',[new Float32Array(120).fill(.2),new Float32Array(120).fill(.1)]],
    ['B',[new Float32Array(120).fill(-.42)]],
  ])
  let doc=addTake(blank(),'A','Original',400,120)
  const id=doc.tracks[0].clips[0].id
  doc=edit(edit(doc,id,'trim-start',408),id,'split',480)
  doc=addTake(doc,'B','Second',0,120)
  doc.tempo=117
  return {doc,media}
}

async function entries(blob:Blob) {
  const bytes=Buffer.from(await blob.arrayBuffer())
  const sources=new Map<string,Buffer<ArrayBuffer>>()
  let offset=0
  while(bytes.readUInt32LE(offset)===0x04034b50) {
    const start=offset+30+bytes.readUInt16LE(offset+26)
    const path=bytes.subarray(offset+30,start).toString()
    offset=start+bytes.readUInt32LE(offset+18)
    sources.set(path,bytes.subarray(start,offset))
  }
  const wav=(path:string)=>new File([sources.get(path)!],path.slice(6))
  function copy(missing:string[]=[],damage:Record<string,number>={}) {
    const zip=storedZip()
    for(const [path,payload] of sources) {
      if(missing.includes(path)) continue
      const data=Buffer.from(payload)
      if(damage[path]!==undefined) data[damage[path]]^=1
      zip.append(path,new Blob([data]),crc32(payload))
    }
    return new File([zip.finish()],'backup.zip')
  }
  return {sources,wav,copy}
}
async function repair(blob:Blob) {
  const plan=await reviewSession(blob)
  if(!(plan instanceof ArchiveRelink)) throw Error('Expected a relink prompt.')
  return plan
}

describe('explicit archive relink',()=>{
  it('retains normal reads, isolates manual recovery, verifies an original WAV and reopens an independent copy',async()=>{
    const {doc,media}=fixture()
    const zip=archive(doc,media)
    expect(await reviewSession(zip)).toEqual({doc,media})
    const {copy,wav}=await entries(zip)
    const file=copy([],{[a]:89})
    const before=await file.arrayBuffer()
    await expect(unpack(file)).rejects.toThrow(/checksum/)
    await expect(openSession(file)).rejects.toThrow(/checksum/)
    const plan=await repair(file)
    expect(plan.needs).toMatchObject([{asset:'A',clips:2,frames:120,track:'Original'}])
    expect(plan.unverified).toBe(false)
    expect(()=>plan.recover()).toThrow(/every/)
    await expect(plan.choose(wav(b),'A')).rejects.toThrow(/take-A/)
    await expect(plan.choose(new File([wav(b)],'take-A.wav'),'A')).rejects.toThrow(/match/)
    const wrong=await wav(a).arrayBuffer()
    new Uint8Array(wrong)[80]^=1
    await expect(plan.choose(new File([wrong],'take-A.wav'),'A')).rejects.toThrow(/checksum/)
    expect(plan.count).toBe(0)
    await plan.choose(wav(a),'A')
    const next=plan.recover()
    expect(next.doc.id).not.toBe(doc.id)
    expect(next.doc.name).toContain('Recovered')
    expect({...next.doc,id:doc.id,name:doc.name}).toEqual(doc)
    expect(await readFrames(next.media.get('A')!,0,120)).toEqual(media.get('A'))
    expect(next.media.get('B')).toEqual(media.get('B'))
    expect((await unpack(await archiveAsync(next.doc,next.media))).media).toEqual(media)
    expect(await file.arrayBuffer()).toEqual(before)
    await expect(unpack(file)).rejects.toThrow(/checksum/)
  })

  it('validates an absent source independently including all split offsets and requires positive confirmation',async()=>{
    const {doc,media}=fixture()
    const {copy,wav}=await entries(archive(doc,media))
    const file=copy([a])
    await expect(unpack(file)).rejects.toThrow(/Missing/)
    const plan=await repair(file)
    expect(plan.unverified).toBe(true)
    for(const [frames,rate,bad] of [[119,48000,0],[120,44100,0],[120,48000,1]]) {
      const samples=new Float32Array(frames*2)
      if(bad) samples[0]=NaN
      const wrong=new File([waveHeader(2,frames,32,rate),samples],'take-A.wav')
      await expect(plan.choose(wrong,'A')).rejects.toThrow(/short|format|sample/)
      expect(plan.count).toBe(0)
    }
    await plan.choose(wav(a),'A')
    expect(()=>plan.recover()).toThrow(/Confirm/)
    plan.clear('A')
    expect(()=>plan.recover(true)).toThrow(/every/)
    await plan.choose(wav(a),'A')
    expect(plan.recover(true).doc.tracks).toEqual(doc.tracks)
  })

  it('verifies replacement backup identity and CRC, stages multiple choices atomically and ignores donor settings',async()=>{
    const {doc,media}=fixture()
    const {copy}=await entries(archive(doc,media))
    const plan=await repair(copy([b],{[a]:0}))
    const other=await entries(archive({...doc,id:uid()},media))
    await expect(plan.choose(other.copy(),null)).rejects.toThrow(/same project/)
    await expect(plan.choose(copy([],{[b]:90}),null)).rejects.toThrow(/checksum/)
    expect(plan.count).toBe(0)
    const changed=await entries(archive({...doc,tempo:141},media))
    await plan.choose(changed.copy(),null)
    expect(plan.count).toBe(2)
    expect(plan.recover(true).doc.tempo).toBe(117)
  })

  it('never treats structural, metadata, unsupported or extra-file failures as relinkable',async()=>{
    const {doc,media}=fixture()
    const {copy,sources}=await entries(archive(doc,media))
    for(const path of ['OpenStudio.osproj','OpenStudio.settings.json']) {
      await expect(reviewSession(copy([b],{[path]:0}))).rejects.toThrow()
    }
    await expect(reviewSession(copy().slice(0,-1))).rejects.toThrow()
    sources.get(a)!.writeUInt32LE(44100,24)
    await expect(reviewSession(copy())).rejects.toThrow(/format/)
    sources.set('media/take-C.wav',sources.get(b)!)
    await expect(reviewSession(copy([a]))).rejects.toThrow(/Unexpected media/)
  })

  it.each(['locked','pad','review','print','dry'] as const)('requires a known checksum for %s dependencies',async(kind)=>{
    const {doc,media}=fixture()
    const clip=doc.tracks[1].clips[0]
    if(kind==='locked') clip.locked=true
    if(kind==='pad') {
      doc.pads=emptyBank()
      doc.pads[0]={id:clip.id,gain:1,loop:false,shift:0}
    }
    if(kind==='review') {
      const cue={id:'cue',text:'Line',from:0,to:120}
      doc.cues=[{...cue,take:reviewTake(cue,clip)}]
    }
    if(kind==='print'||kind==='dry') {
      media.set('dry',[new Float32Array(120)])
      clip.processing={dry:'dry',offset:0,name:'Original',preset:{version:1,rack:rackDefaults}}
    }
    const {copy,wav}=await entries(archive(doc,media))
    const path=kind==='dry'?'media/take-dry.wav':b
    await expect(reviewSession(copy([path]))).rejects.toThrow(/protected/)
    const plan=await repair(copy([],{[path]:1}))
    await plan.choose(wav(path),kind==='dry'?'dry':'B')
    expect(plan.recover().doc.tracks).toEqual(doc.tracks)
  })

  it('keeps desktop-linked projects out of independent recovery for print and overdub loss',async()=>{
    const {media}=fixture()
    const doc=addTake(addTake(blank(),'A','Print',0,120),'B','Overdub',0,120)
    doc.desktop={version:1,trackId:doc.tracks[0].id,projectHash:'a'.repeat(64)}
    const {copy}=await entries(archive(doc,media))
    expect(await reviewSession(copy())).toEqual({doc,media})
    for(const path of [a,b]) {
      await expect(reviewSession(copy([path]))).rejects.toThrow(/Desktop overdubs/)
      await expect(reviewSession(copy([],{[path]:70}))).rejects.toThrow(/Desktop overdubs/)
    }
  })

  it('preserves arrangement checks and refuses cancelled work before publication',async()=>{
    const {doc,media}=fixture()
    const {copy,wav}=await entries(await desktopArrangement(doc,media))
    const file=copy([b])
    const stop=new AbortController()
    stop.abort()
    await expect(reviewSession(file,stop.signal)).rejects.toMatchObject({name:'AbortError'})
    const plan=await repair(file)
    const task=new AbortController()
    const pending=plan.choose(wav(b),'B',task.signal)
    await expect(plan.choose(wav(b),'B')).rejects.toThrow(/Wait/)
    task.abort()
    await expect(pending).rejects.toMatchObject({name:'AbortError'})
    expect(plan.count).toBe(0)
    await plan.choose(wav(b),'B')
    expect(plan.recover(true).doc.tempo).toBe(117)
  })
})

describe('checked editable project export',()=>{
  const project='OpenStudio-checked.osproj',inventory='OpenStudio.inventory.json'
  const settings='OpenStudio.settings.json',reference='OpenStudio.overdub.json'

  it('preserves the desktop descriptor and ordinary transport, project identity and companion mix settings',async()=>{
    const {doc,media}=fixture()
    const standard=await archiveAsync(doc,media)
    const legacy=await entries(standard)
    const checked=await editableArchive(doc,media)
    const {sources}=await entries(checked)
    expect([...sources.keys()]).toEqual([project,inventory,settings,a,b])
    expect(sources.get(project)).toEqual(legacy.sources.get('OpenStudio.osproj'))
    expect(parseValidatedProject(sources.get(project)!.toString()).projectPersistentId).toBe(doc.id)
    for(const path of [settings,a,b]) expect(sources.get(path)).toEqual(legacy.sources.get(path))
    expect(await unpack(checked)).toEqual({doc,media})
    expect(await reviewSession(checked)).toEqual({doc,media})
    expect(await unpack(standard)).toEqual({doc,media})
    expect(await standard.arrayBuffer()).toEqual(await archive(doc,media).arrayBuffer())
    expect(await checked.arrayBuffer()).toEqual(await (await editableArchive(doc,media)).arrayBuffer())
    const early=new AbortController()
    early.abort()
    await expect(editableArchive(doc,media,early.signal)).rejects.toMatchObject({name:'AbortError'})
    const empty=blank()
    expect((await unpack(await editableArchive(empty,new Map()))).doc).toEqual(empty)
  })

  it('counts only unique exported PCM, throttles progress and never completes after cancellation',async()=>{
    const frames=2*65536+7
    const doc=addTake(addTake(blank(),'A','First',0,frames),'A','Shared',0,frames)
    const media:Media=new Map([['A',[new Float32Array(frames)]],['unused',[new Float32Array(frames)]]])
    const saved:number[]=[]
    await editableArchive(doc,media,undefined,f=>saved.push(f))
    expect(saved).toEqual([0,.49,.99,1])
    const empty:number[]=[]
    await editableArchive(blank(),new Map(),undefined,f=>empty.push(f))
    expect(empty).toEqual([0,1])
    const job=new AbortController(),cancelled:number[]=[]
    const result=editableArchive(doc,media,job.signal,f=>{
      cancelled.push(f)
      if(f>0) job.abort()
    })
    await expect(result).rejects.toMatchObject({name:'AbortError'})
    expect(cancelled).toEqual([0,.49])
  })

  it('requires the complete inventory and exact settings even after a re-pack with fresh ZIP checksums',async()=>{
    const {doc,media}=fixture()
    const {copy,sources}=await entries(await editableArchive(doc,media))
    await expect(reviewSession(copy([inventory]))).rejects.toThrow(/inventory/)
    await expect(unpack(copy([settings]))).rejects.toThrow(/metadata/)
    const original=sources.get(settings)!
    sources.set(settings,Buffer.from(original.toString().replace('117','114')))
    await expect(reviewSession(copy([b]))).rejects.toThrow(/metadata/)
    sources.set(settings,original)
    sources.set(project,Buffer.from(sources.get(project)!.toString().replace('Original','Replaced')))
    await expect(openSession(copy())).rejects.toThrow(/metadata/)
    const empty=await entries(await editableArchive(blank(),new Map()))
    await expect(reviewSession(empty.copy([inventory]))).rejects.toThrow(/inventory/)
  })

  it('blocks descriptor identity drift, invalid declarations and extra or dropped dependencies',async()=>{
    const {doc,media}=fixture()
    const {copy,sources}=await entries(await editableArchive(doc,media))
    const value=JSON.parse(sources.get(inventory)!.toString())
    const [first,second]=value.sources
    for(const change of [{project:uid()},{version:2},{extra:1},{metadata:[]},{sources:[first]},
        {sources:[first,first]},{sources:[first,{...second,path:'media/take-C.wav'}]},
        {sources:[first,{...second,bytes:59}]},{sources:[first,{...second,crc:-1}]},
        {sources:[first,{...second,fingerprint:{channels:1,pages:[]}}]}]) {
      sources.set(inventory,Buffer.from(JSON.stringify({...value,...change})))
      await expect(reviewSession(copy([a]))).rejects.toThrow(/inventory|metadata/)
    }
  })

  it('keeps desktop-linked archives protected if their reference, settings or media vanish',async()=>{
    const {media}=fixture()
    const doc=addTake(addTake(blank(),'A','Print',0,120),'B','Overdub',0,120)
    doc.desktop={version:1,trackId:doc.tracks[0].id,projectHash:'a'.repeat(64)}
    doc.tempo=113
    const {copy,sources}=await entries(await editableArchive(doc,media))
    expect((await unpack(copy())).doc).toEqual(doc)
    for(const paths of [[reference],[settings],[settings,reference]]) {
      await expect(reviewSession(copy(paths))).rejects.toThrow(/metadata/)
    }
    for(const path of [a,b]) await expect(reviewSession(copy([path]))).rejects.toThrow(/Desktop overdubs/)
    sources.set(reference,Buffer.from(JSON.stringify({...doc.desktop,projectHash:'b'.repeat(64)})))
    await expect(reviewSession(copy())).rejects.toThrow(/metadata/)
  })

  it.each(['locked','pad','review','print','dry'] as const)('requires the original bytes to restore an absent %s source',async kind=>{
    const {doc,media}=fixture()
    const clip=doc.tracks[1].clips[0]
    if(kind==='locked') clip.locked=true
    if(kind==='pad') {
      doc.pads=emptyBank()
      doc.pads[0]={id:clip.id,gain:1,loop:false,shift:0}
    }
    if(kind==='review') {
      const cue={id:'cue',text:'Line',from:0,to:120}
      doc.cues=[{...cue,take:reviewTake(cue,clip)}]
    }
    if(kind==='print'||kind==='dry') {
      media.set('dry',[new Float32Array(135).fill(.1)])
      clip.processing={dry:'dry',offset:15,name:'Original',preset:{version:1,rack:rackDefaults}}
    }
    const path=kind==='dry'?'media/take-dry.wav':b
    const id=kind==='dry'?'dry':'B'
    const {copy,wav}=await entries(await editableArchive(doc,media))
    const broken=copy([path])
    await expect(unpack(broken)).rejects.toThrow(/Missing/)
    const plan=await repair(broken)
    expect(plan.unverified).toBe(false)
    const wrong=await wav(path).arrayBuffer()
    new Uint8Array(wrong)[99]^=1
    await expect(plan.choose(new File([wrong],wav(path).name),id)).rejects.toThrow(/checksum/)
    expect(plan.count).toBe(0)
    await plan.choose(wav(path),id)
    const next=plan.recover()
    expect(next.doc.id).not.toBe(doc.id)
    expect({...next.doc,id:doc.id,name:doc.name}).toEqual(doc)
    expect(await unpack(await editableArchive(next.doc,next.media))).toEqual({doc:next.doc,media})
  })

  it('validates a damaged protected print and missing dry source as one atomic same-project donor task',async()=>{
    const {doc,media}=fixture()
    const dry='media/take-dry.wav'
    const clip=doc.tracks[1].clips[0]
    media.set('dry',[new Float32Array(120).fill(.2)])
    clip.processing={dry:'dry',offset:0,name:'Voice',preset:{version:1,rack:rackDefaults}}
    const zip=await editableArchive(doc,media)
    const {copy,sources}=await entries(zip)
    sources.get(b)![90]^=1
    const plan=await repair(copy([dry]))
    expect(plan.needs.map(n=>n.asset)).toEqual(['B','dry'])
    await expect(plan.choose(new File([await editableArchive({...doc,id:uid()},media)],'other.zip'),null)).rejects.toThrow(/same project/)
    const changed=new Map(media)
    changed.set('dry',[new Float32Array(120).fill(.8)])
    await expect(plan.choose(new File([await editableArchive(doc,changed)],'revision.zip'),null)).rejects.toThrow(/match/)
    expect(plan.count).toBe(0)
    await plan.choose(new File([archive({...doc,tempo:120},media)],'older.zip'),null)
    expect(plan.count).toBe(2)
    expect(plan.recover().doc.tempo).toBe(117)
  })

  it('verifies every channel and the final partial page of disk-backed WAVs independently of the ZIP CRC',async()=>{
    const frames=65536+7
    const doc=addTake(blank(),'A','Left and right',0,frames)
    const media:Media=new Map([['A',{kind:'pcm-f32',frames,
      planes:[.3,-.7].map(v=>new Blob([new Float32Array(frames).fill(v)]))}]])
    const {copy,sources,wav}=await entries(await editableArchive(doc,media))
    const missing=await repair(copy([a]))
    const manifest=JSON.parse(sources.get(inventory)!.toString())
    const row=manifest.sources[0]
    expect(row.fingerprint.pages).toHaveLength(2)
    const sound=(await openSession(copy())).media.get('A')!
    expect(await readFrames(sound,65535,8)).toEqual(await readFrames(media.get('A')!,65535,8))
    row.fingerprint.pages[1]='0'.repeat(64)
    sources.set(inventory,Buffer.from(JSON.stringify(manifest)))
    await expect(unpack(copy())).rejects.toThrow(/checksum/)
    await expect(missing.choose(copy(),null)).rejects.toThrow(/source inventory/)
    expect(missing.count).toBe(0)
    const plan=await repair(copy())
    await expect(plan.choose(wav(a),'A')).rejects.toThrow(/checksum/)
    expect(plan.count).toBe(0)
  })
})

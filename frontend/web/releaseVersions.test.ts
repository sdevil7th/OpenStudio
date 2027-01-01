import { expect, it } from 'vitest'
import { addVersion, maxVersions, readVersions, reviewVersionKit, type ReleaseVersion } from './releaseVersions'

const release={artist:'Band',title:'One',link:'https://soundcloud.com/artist/one'}
it('separates release fields from permissions, listener state and private data',()=>{
  const draft={...release,published:true,following:true,consent:true,notes:'private'}
  const rows=addVersion([],draft,123)
  expect(rows).toEqual([{at:123,release}])
  expect(readVersions(JSON.stringify(rows))).toEqual(rows)
  expect(()=>readVersions(JSON.stringify([{at:123,release:draft}]))).toThrow()
  expect(()=>addVersion(rows,draft)).toThrow(/already/)
  expect(()=>addVersion(rows,{...release,link:release.link+'?secret=1'})).toThrow()
})

it('never evicts a release silently or reuses an ID on colliding writes',()=>{
  let history:ReleaseVersion[]=[]
  for(let i=0;i<maxVersions;i++) history=addVersion(history,{...release,title:String(i)},1)
  expect(history[0].at).toBe(maxVersions)
  expect(()=>addVersion(history,release)).toThrow(/room/)
  expect(()=>readVersions(JSON.stringify([history[0],history[0]]))).toThrow()
  expect(()=>addVersion([{at:8640000000000000,release}],{...release,title:'Two'})).toThrow()
})

it('validates optional private project stamps separately from release fields',()=>{
  const row={at:12,release,projectStamp:'f'.repeat(64)}
  const [saved]=readVersions(JSON.stringify([row]))
  expect(saved).toEqual(row)
  expect(saved.release).not.toHaveProperty('projectStamp')
  expect(()=>readVersions(JSON.stringify([{...row,projectStamp:['a'.repeat(64)]}]))).toThrow()
  expect(()=>readVersions(JSON.stringify([{...row,projectStamp:'file:///private-demo'}]))).toThrow()
  expect(()=>readVersions(JSON.stringify([{...row,release:{...release,projectStamp:row.projectStamp}}]))).toThrow()
})

it('matches an unchanged editable ZIP even when the reader rebuilds keys, preserving array order, project identity and exact v1 references',async()=>{
  const {compareVersion}=await import('./releaseVersions')
  const {compareProject}=await import('./creator/listeningSource')
  const {editableArchive,archiveAsync,unpack}=await import('./archive')
  const {addTake,blank}=await import('./session')
  const doc=addTake(addTake(blank(),'one','Vocal',10,32),'two','Piano',2,40)
  const media=new Map([['one',[new Float32Array(40).fill(.1)]],['two',[new Float32Array(40).fill(.2)]]])
  doc.tracks[0].clips[0].offset=8
  doc.tracks[0].pan=.25
  doc.cues=[{text:'Original',id:'line',from:0,to:48000,line:{language:'bn',speaker:'Actor'}}]
  const original=await compareProject(doc)
  const oldBytes=new TextEncoder().encode('OpenStudio arrangement v1\n'+JSON.stringify(doc))
  const oldStamp=Buffer.from(await crypto.subtle.digest('SHA-256',oldBytes)).toString('hex')
  const legacy={at:1234,release,projectStamp:oldStamp}
  const linked={...legacy,projectStamp:original.stamp}
  expect(compareVersion(legacy,original)).toBe('legacy')
  expect(compareVersion({at:1234,release},original)).toBe('unlinked')
  for(const write of [editableArchive,archiveAsync]){
    const restored=await unpack(await write(doc,media))
    expect(restored.doc).toEqual(doc)
    const proof=await compareProject(restored.doc)
    expect(proof.legacy).not.toBe(oldStamp)
    expect(compareVersion(linked,proof)).toBe('match')
    expect(compareVersion(legacy,proof)).toBe('different')
  }
  for(const change of [{tracks:doc.tracks.slice().reverse()},{id:'independent'},{name:'Renamed'},{cues:[]}]){
    expect(compareVersion(linked,await compareProject({...doc,...change}))).toBe('different')
  }
  doc.tracks[0].clips[0].offset=1
  expect(compareVersion(linked,await compareProject(doc))).toBe('different')
})

it('reviews bounded v1 kit text without importing a project identity, visibility or listener permissions',async()=>{
  const {kitContent}=await import('./creator/releases')
  const file=(text:string)=>new File([text],'kit.json')
  const raw=kitContent({...release,credits:'Credit A',tags:'demo'})
  const reviewed=await reviewVersionKit(file(raw))
  expect(addVersion([],reviewed,5)).toEqual([{at:5,release:{...release,credits:'Credit A',tags:'demo'}}])
  for(const fields of [{projectStamp:'a'.repeat(64)},{published:true},{consent:true},{title:'\u202eabc'},{link:'file:///x'}])
    await expect(reviewVersionKit(file(JSON.stringify({...JSON.parse(raw),release:{...release,...fields}})))).rejects.toThrow(/valid/)
  await expect(reviewVersionKit(file(JSON.stringify({...JSON.parse(raw),version:2})))).rejects.toThrow()
  await expect(reviewVersionKit(new File([new Uint8Array([255]),raw],'kit.json'))).rejects.toThrow()
  const huge={size:8193,arrayBuffer:()=>{throw Error('must not read')}} as unknown as File
  await expect(reviewVersionKit(huge)).rejects.toThrow(/8 KiB/)
})

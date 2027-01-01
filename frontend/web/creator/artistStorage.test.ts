import { expect, it } from 'vitest'
import { versionKey } from '../releaseVersions'
import { ArtistConflict, artistSnapshot, checkFeedback, commitPreview, currentLibrary, eraseArtist, visibleKit } from './artistStorage'
import { feedbackKey } from './feedback'
import { emptyLibrary, libraryKey, previewKey, releasePreview, updateLibrary, updatePreview } from './releases'
import { splitKey } from './splits'

const original = releasePreview({artist:'Quartz',title:'One',link:'https://soundcloud.com/artist/first'},null)
function storage() {
  const records = new Map<string,string>()
  return {
    getItem: (key:string) => records.get(key) ?? null,
    setItem: (key:string,raw:string) => {records.set(key,raw)},
    removeItem: (key:string) => {records.delete(key)},
  }
}

it('rejects all stale preview mutations after edit, block or deletion in another window',()=>{
  for(const replacement of [{...original,title:'New'},updatePreview(original,'block'),null]) {
    const db=storage()
    const before=commitPreview(db,null,original)
    const after=commitPreview(db,before,replacement)
    for(const next of [null,{...original,title:'Old'},...(['follow','report','block','unpublish'] as const)
      .map(action=>updatePreview(original,action))]) {
      expect(()=>commitPreview(db,before,next)).toThrow(ArtistConflict)
      expect(db.getItem(previewKey)).toBe(after)
    }
  }
})

it('distinguishes empty, unreadable and newly created previews and preserves the baseline after a failed save',()=>{
  const db=storage()
  expect(()=>commitPreview(db,undefined,original)).toThrow(ArtistConflict)
  const saved=commitPreview(db,null,original)
  expect(()=>commitPreview(db,null,original)).toThrow(ArtistConflict)
  expect(()=>commitPreview({...db,setItem(){throw Error('Full')}},saved,{...original,title:'Second'})).toThrow('Full')
  expect(db.getItem(previewKey)).toBe(saved)
  expect(commitPreview(db,saved,null)).toBeNull()
})

it('checks every artist record before erasure, preserves current data on stale confirmation and leaves sessions alone',()=>{
  for(const key of [previewKey,libraryKey,splitKey,feedbackKey,versionKey]) {
    const db=storage()
    db.setItem('project','stay')
    db.setItem(versionKey,'private')
    const saved=commitPreview(db,null,original)
    const before=artistSnapshot(db)
    db.setItem(key,'other window')
    const current=artistSnapshot(db)
    expect(()=>eraseArtist(db,saved,before)).toThrow(ArtistConflict)
    expect(artistSnapshot(db)).toEqual(current)
    eraseArtist(db,db.getItem(previewKey),current)
    expect(artistSnapshot(db)).toEqual([null,null,null,null,null])
    expect(db.getItem('project')).toBe('stay')
  }
})

it('checks the reviewed inbox including a newer reply and a concurrent erase',()=>{
  const db=storage()
  checkFeedback(db,null)
  db.setItem(feedbackKey,'first')
  expect(()=>checkFeedback(db,null)).toThrow(ArtistConflict)
  checkFeedback(db,'first')
  db.setItem(feedbackKey,'second')
  expect(()=>checkFeedback(db,'first')).toThrow(ArtistConflict)
  expect(db.getItem(feedbackKey)).toBe('second')
  db.removeItem(feedbackKey)
  expect(()=>checkFeedback(db,'second')).toThrow(ArtistConflict)
})

it('requires a current library for edits and an exact, still-visible kit for copying',()=>{
  const db=storage()
  const {link,artist}=original
  const kit=updateLibrary(emptyLibrary(),{type:'import',release:original})
  db.setItem(libraryKey,JSON.stringify(kit))
  expect(currentLibrary(db,kit)).toEqual(kit)
  visibleKit(db,original)
  const edited=updateLibrary(kit,{type:'comment',text:'A later comment',link})
  db.setItem(libraryKey,JSON.stringify(edited))
  expect(()=>currentLibrary(db,kit)).toThrow(ArtistConflict)
  visibleKit(db,original)
  for(const next of [
    updateLibrary(kit,{type:'remove',link}),
    updateLibrary(kit,{type:'report',link,reason:'Spam'}),
    updateLibrary(kit,{type:'block',artist}),
    updateLibrary(emptyLibrary(),{type:'import',release:{...original,title:'Replaced'}}),
  ]){
    db.setItem(libraryKey,JSON.stringify(next))
    expect(()=>visibleKit(db,original)).toThrow(ArtistConflict)
    expect(()=>currentLibrary(db,kit)).toThrow(ArtistConflict)
    expect(db.getItem(libraryKey)).toBe(JSON.stringify(next))
  }
})

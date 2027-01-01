import {expect,it} from 'vitest'
import {addTake,blank,uid,type Media} from './session'
import {assertStoredKey,checkStored,checkVersion,compareVersions,expireVersions,healthyIndex,inventory,prepareVersion,trashLife,visibleVersions} from './projectLibrary'

function song(){
  const doc=addTake(blank(),'voice','Vocal',0,48)
  const media:Media=new Map([['voice',[new Float32Array(96)]]])
  return {doc,media}
}

it('expires nothing from an ambiguous, damaged or future index',()=>{
  const a={id:uid(),name:'Song',saved:3,size:1}
  const trash={...a,id:uid(),trashed:6}
  expect(expireVersions([a,trash],trashLife+6)).toEqual([trash])
  for(const invalid of [{...a,trashed:10},{...a,id:uid(),saved:0},{...a,id:uid(),trashed:-1},
    {...a,id:uid(),trashed:Infinity},{...a,id:uid(),trashed:2},{...a,id:uid(),size:NaN},
    {...a,id:uid(),saved:trashLife+12}]){
    expect(expireVersions([a,trash,invalid],trashLife+10)).toEqual([])
  }
  expect(healthyIndex(null)).toBe(false)
  expect(healthyIndex([null])).toBe(false)
})
it('validates stored identities before comparing, indexing or showing a copy',()=>{
  const {doc,media}=song()
  expect(()=>checkStored({...doc,id:undefined!},media)).toThrow(/ID/)
  expect(()=>checkStored({...doc,name:{} as string},media)).toThrow(/title/)
  expect(()=>checkStored(doc,new Map([...media,[undefined!,[]]]))).toThrow(/ID/)
  expect(()=>assertStoredKey(13)).toThrow(/ID/)
  const {row,data}=prepareVersion({pin:{doc,media}},123)
  expect(()=>checkVersion({...row,size:1},data)).toThrow(/details/)
  expect(()=>checkVersion({...row,project:uid()},data)).toThrow(/details/)
  expect(checkVersion({...row,project:undefined},data)).toBe(data)
})
it('creates independent projects and keeps legacy template labels separate from original titles',()=>{
  const pin=song()
  const {row,data}=prepareVersion({pin,copy:pin.doc.name,note:'  New vocal  ',parent:uid()},123)
  expect(row.project).not.toBe(pin.doc.id)
  expect(data.media).toBe(pin.media)
  expect(row.note).toBe('New vocal')
  expect(checkVersion(row,data)).toBe(data)
  const template=prepareVersion({pin,template:'Studio kit'},123)
  expect(checkVersion(template.row,pin)).toBe(pin)
  expect(visibleVersions([row,template.row],'vocal','Name')).toEqual([row])
  const trashed={...row,trashed:125}
  expect(visibleVersions([trashed],'','Recent')).toEqual([])
  expect(visibleVersions([trashed],'','Trash')).toEqual([trashed])
  expect(()=>prepareVersion({pin,copy:' '},123)).toThrow()
  expect(()=>prepareVersion({pin,note:'x'.repeat(161)},123)).toThrow()
  pin.doc.desktop={version:1,projectHash:'1'.repeat(64),trackId:pin.doc.tracks[0].id}
  expect(()=>prepareVersion({pin,copy:'Title'},123)).toThrow(/desktop return/)
})
it('counts shared trimmed audio once and exposes dry, muted take and pad dependencies without decoding',()=>{
  const state=song(), t=state.doc.tracks[0], c=t.clips[0]
  t.takeGroup='voices'
  t.muted=true
  t.clips.push({...c,id:uid(),start:48,processing:{dry:'dry'} as NonNullable<typeof c.processing>})
  state.media.set('dry',{kind:'pcm-f32',frames:48,planes:[new Blob([new ArrayBuffer(192)])]})
  state.doc.pads=[{id:c.id,gain:1,shift:0,loop:false},{id:'missing',gain:1,shift:0,loop:false}]
  const {entries,missing}=inventory(state)
  expect(entries).toHaveLength(2)
  expect(entries[0].bytes).toBe(384)
  expect(entries[0].uses).toHaveLength(3)
  expect(entries[0].uses[0]).toContain('Take · Muted · Trimmed')
  expect(entries[1].uses[0]).toContain('Unprocessed original')
  expect(missing).toEqual(['Pad 2'])
})
it('distinguishes edits, track controls, markers, tempo and changed source shape without comparing PCM values',()=>{
  const a=song(),b=structuredClone(a)
  b.media.set('voice',[new Float32Array(96).fill(1)])
  expect(compareVersions(a,b)).toEqual([])
  b.doc.tracks[0].volume=0.5
  b.doc.tracks[0].clips[0].length=24
  b.doc.tempo=80
  b.doc.notes='Take 1'
  b.media.set('voice',[new Float32Array(48)])
  expect(compareVersions(a,b)).toEqual(['Tempo and meter','Guides and notes','Clips or edits · Vocal',
    'Track controls or properties · Vocal','Source IDs, lengths or channels'])
})

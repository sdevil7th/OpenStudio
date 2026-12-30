import {expect,it} from 'vitest'
import {addTake,blank,validate} from './session'
import {captureMix} from './mixSnapshots'
import {exportMixPreset,importMixPreset,mapMixPreset,mixSize} from './mixExchange'

function fixture(){
  const doc=addTake(addTake(blank(),'a','Private name',0,24),'b','Second',0,24)
  const [one,two]=doc.tracks
  doc.master=.3
  one.bus=0
  one.phase=true
  one.sends=[{gain:.45,bus:2,muted:false,pre:true,phase:true,pan:-.5}]
  two.inserts={drive:.1,width:1.2,mix:.3,bypass:false}
  const mix=captureMix(doc,'Verse').snapshots![0]
  mix.buses[0].output=1
  return {doc,mix}
}
it('remaps the complete graph while keeping local sources, IDs, and automation points',async()=>{
  const {doc,mix}=fixture()
  const file=exportMixPreset(mix)
  const text=await file.text()
  for(const name of [doc.id,'Private name',...doc.tracks.map(t=>t.id)]) expect(text).not.toContain(name)
  const received=await importMixPreset(file)
  const dest=fixture().doc
  const [a,b]=dest.tracks
  a.automation=[{frame:0,gain:.81}]
  const mapped=mapMixPreset(dest,received,[b.id,a.id])
  expect(mapped.tracks[1].sends).toEqual(mix.tracks[0].sends)
  expect(mapped.tracks[0].inserts).toEqual(mix.tracks[1].inserts)
  expect(mapped.tracks[0].clips).toBe(a.clips)
  expect(mapped.tracks[0].automation).toBe(a.automation)
  expect(mapped.buses![0].output).toBe(1)
  validate(mapped,new Map([['a',[new Float32Array(24)]],['b',[new Float32Array(24)]]]))
  for(const ids of [[a.id],[a.id,a.id],[a.id,'other']]) expect(()=>mapMixPreset(dest,received,ids)).toThrow()
})
it('rejects unknown versions, extra fields, routing cycles and excessive payloads',async()=>{
  const {mix}=fixture()
  const data=JSON.parse(await exportMixPreset(mix).text())
  for(const copy of [{...data,version:2},{...data,path:'file'}, {...data,mix:{...data.mix,audio:'x'}}])
    await expect(importMixPreset(new Blob([JSON.stringify(copy)]))).rejects.toThrow()
  data.mix.buses[1].output=0
  await expect(importMixPreset(new Blob([JSON.stringify(data)]))).rejects.toThrow()
  await expect(importMixPreset(new Blob([new Uint8Array(mixSize+1)]))).rejects.toThrow()
})

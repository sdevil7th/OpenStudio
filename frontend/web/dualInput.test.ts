import {it,expect} from 'vitest'
import {blank,diskCopy,readFrames,validate} from './session'
import {recordedTake} from './library'
import {archiveAsync,unpack} from './archive'

const draft={asset:'one',secondAsset:'two',channels:2 as const,name:'Pair',start:8,correction:12}
const planes=[new Float32Array(64).fill(.5),new Float32Array(64).fill(-.25)]
it('keeps both dry channels aligned and distinct in RAM, journal and ZIP',async()=>{
  for(const source of [planes,diskCopy(planes)]) {
    const {doc,media}=recordedTake({doc:blank(),media:new Map()},draft,source)
    validate(doc,media)
    const copy=await unpack(await archiveAsync(doc,media))
    expect(copy.doc.tracks).toHaveLength(2)
    for(const [i,t] of copy.doc.tracks.entries()) {
      expect(t.clips[0]).toMatchObject({start:0,offset:4,length:60})
      expect(await readFrames(copy.media.get(t.clips[0].asset)!,0,64)).toEqual([planes[i]])
    }
  }
})
it('rejects incomplete or colliding pair data without touching the workspace',()=>{
  const state={doc:blank(),media:new Map()}
  expect(()=>recordedTake(state,draft,planes.slice(0,1))).toThrow()
  expect(()=>recordedTake(state,{...draft,secondAsset:'one'},planes)).toThrow()
  expect(state.media.size).toBe(0)
  expect(state.doc.tracks).toHaveLength(0)
})

it('rejects incomplete, misaligned and colliding maps before publishing any tracks',()=>{
  const state={doc:blank(),media:new Map()}
  const four={...draft,channels:4,extraAssets:['three','four'],inputPins:[3,4,2,1]}
  const all=[...planes,...planes]
  expect(recordedTake(state,four,all).doc.tracks.map(t=>t.name)).toEqual([3,4,2,1].map(i=>'Pair · Input '+i))
  expect(()=>recordedTake(state,four,[...all.slice(0,3),new Float32Array(60)])).toThrow(/Incomplete/)
  expect(()=>recordedTake(state,four,all.slice(0,3))).toThrow(/Incomplete/)
  expect(()=>recordedTake(state,{...four,extraAssets:['three','one']},all)).toThrow(/conflict/)
  expect(()=>recordedTake(state,{...four,inputPins:[3,4,4,2]},all)).toThrow(/assignment/)
  expect(state.media.size).toBe(0)
  expect(state.doc.tracks).toHaveLength(0)
})

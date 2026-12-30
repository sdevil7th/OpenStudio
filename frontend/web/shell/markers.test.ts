import { expect, it } from 'vitest'
import { archive, unpack } from '../archive'
import { addTake, blank, FRAME_LIMIT, type Media } from '../session'
import { extras, restoreSettings } from '../settings'
import { regionSpan, saveEditRange, changeMarker, checkMarkers, makeMarker, MARKER_LIMIT, seekMarker } from './markers'

it('keeps exact marker and region frames in a ZIP without changing older projects', async () => {
  const media: Media = new Map([['audio', [new Float32Array(15000)]]])
  const original = addTake(blank(), 'audio', 'Take', 0, 15000)
  expect(extras(original)).toBeUndefined()
  const region = makeMarker(original, 1234, 14567)
  const doc = changeMarker(changeMarker(original, region), makeMarker(original, 100))
  const restored = await unpack(archive(doc, media))
  expect(restored.doc.markers).toEqual(doc.markers)
  expect(restored.doc.markers?.map(m => m.from)).toEqual([100, 1234])
  expect(seekMarker(doc, 1234, 1)).toBe(14567)
  expect(seekMarker(doc, 1234, -1)).toBe(100)
  expect(seekMarker(doc, 14567, 1)).toBeUndefined()
  const moved = changeMarker(doc, { ...region, from: 25 })
  expect(moved.markers?.map(m => m.from)).toEqual([25, 100])
  expect(changeMarker(moved, region, true).markers).toHaveLength(1)
  expect(original.markers).toBeUndefined()
  expect((await unpack(archive(original, media))).doc.markers).toBeUndefined()
})

it('rejects invalid persisted markers before applying settings', () => {
  const doc = blank()
  const marker = makeMarker(doc, 4)
  for (const value of [[marker, marker], Array(MARKER_LIMIT + 1), [{ ...marker, from: -1 }],
    [{ ...marker, from: NaN }], [{ ...marker, from: 1.5 }], [{ ...marker, color: 'url(file)' }],
    [{ ...marker, to: 4 }], [{ ...marker, name: '' }], [{ ...marker, to: FRAME_LIMIT + 1 }],
    [{ ...marker, extra: 'unrecognized' }], [marker, makeMarker(doc, 2)]]) {
    expect(() => checkMarkers(value, FRAME_LIMIT)).toThrow()
    expect(() => restoreSettings(doc, { version: 2, bank: [], tracks: [], markers: value })).toThrow()
    expect(doc.markers).toBeUndefined()
  }
})

it('recalls one frame without transport properties and refuses stale, duplicate or out-of-bounds ranges',async()=>{
  const doc=addTake(blank(),'audio','Take',0,15000)
  const media:Media=new Map([['audio',[new Float32Array(15000)]]])
  const span={from:14999,to:15000}
  const saved=saveEditRange(doc,span,'  Last frame  ')
  expect(doc.markers).toBeUndefined()
  const item=(await unpack(archive(saved.doc,media))).doc.markers![0]
  expect(item).toMatchObject({name:'Last frame',id:saved.id})
  expect(regionSpan(item,15000)).toEqual(span)
  expect(regionSpan(item,14999)).toBeUndefined()
  expect(regionSpan(makeMarker(doc,100),15000)).toBeUndefined()
  expect(()=>saveEditRange(saved.doc,span,'Last frame')).toThrow(/already/)
  expect(()=>saveEditRange(doc,span,' '.repeat(5))).toThrow(/name/)
  expect(()=>saveEditRange(doc,span,'a'.repeat(81))).toThrow(/name/)
  for(const bounds of [{from:.1,to:100},{from:-10,to:100},{from:100,to:100},{from:0,to:15001}])
    expect(()=>saveEditRange(doc,bounds,'Invalid')).toThrow(/inside/)
  doc.markers=Array.from({length:MARKER_LIMIT},(_,frame)=>makeMarker(doc,frame))
  expect(()=>saveEditRange(doc,span,'Extra')).toThrow(/256/)
})

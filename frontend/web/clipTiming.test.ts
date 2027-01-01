import { it, expect } from 'vitest'
import { archiveAsync, unpack } from './archive'
import { rampAt } from './clipLevel'
import { asFields, editTiming, parseTiming, slipDragDelta, slipSources, slipWindow, sourceLength } from './clipTiming'
import { drySound, printRack, restoreDry } from './process/editable'
import { emptyBank } from './instruments/padSchema'
import { rackDefaults } from './process/rack'
import { addTake, blank, diskCopy, edit, FRAME_LIMIT, RATE, validate } from './session'

function fixture() {
  const doc = addTake(blank(), 'audio', 'One', 30, 1000)
  const clip = doc.tracks[0].clips[0]
  const source = Float32Array.from({ length: 1000 }, (_, i) => i / 1024)
  const media = new Map([['audio', diskCopy([source])]])
  return { doc, media, source, clip }
}

it('round trips seconds to samples near the session limit and rejects invalid input instead of rounding frame fields', () => {
  for (let i = 0; i < RATE; i++) {
    const t = { start: i, offset: i + 44444, length: FRAME_LIMIT - i }
    const round = parseTiming(asFields(t, 'seconds'), 'seconds')
    if (round.start !== t.start || round.offset !== t.offset || round.length !== t.length)
      throw Error('Lost precision at ' + i)
  }
  const input = { start: '0', offset: '4', length: '1' }
  expect(parseTiming(input, 'frames')).toEqual({ start: 0, offset: 4, length: 1 })
  for (const bad of ['', '  ', '-0.000001', 'Infinity', '1.25', '1e30'])
    expect(() => parseTiming({ ...input, start: bad }, 'frames')).toThrow()
  expect(() => parseTiming({ ...input, offset: '-0.000001' }, 'seconds')).toThrow()
})

it('moves through gaps, permits exact edge contact and leaves other clips, lanes and source media untouched', () => {
  const state = fixture()
  const doc = addTake(edit(state.doc, state.clip.id, 'split', 230), 'audio', 'Other', 30, 1000)
  const track = doc.tracks[0]
  const [clip, other] = track.clips
  const before = structuredClone(doc)
  const move = (start: number) => editTiming({ doc, media: state.media }, clip, { start, offset: 100, length: 200 })
  expect(() => move(31)).toThrow('overlaps')
  expect(() => move(1029)).toThrow('overlaps')
  const moved = move(1030)
  expect(moved.doc.tracks[0].clips[0]).toBe(other)
  expect(moved.doc.tracks[0].clips[1]).toEqual({ ...clip, start: 1030, offset: 100 })
  expect(moved.doc.tracks[1]).toBe(doc.tracks[1])
  expect(moved.media).toBe(state.media)
  expect(doc).toEqual(before)
})

it('guards invalid source windows, session overflow, stale references, clip locks and the protected desktop print', () => {
  const state = fixture()
  const { clip } = state
  for (const patch of [{ start: -1 }, { start: NaN }, { offset: -1 }, { length: 0 }, { offset: 1 },
    { length: 5.5 }, { start: FRAME_LIMIT - clip.length + 1 }])
    expect(() => editTiming(state, clip, { ...clip, ...patch })).toThrow()
  expect(() => editTiming(state, { ...clip }, clip)).toThrow('current')
  clip.locked = true
  expect(() => editTiming(state, clip, clip)).toThrow('Unlock')
  delete clip.locked
  state.doc.desktop = { version: 1, projectHash: 'a'.repeat(64), trackId: state.doc.tracks[0].id }
  expect(() => editTiming(state, clip, clip)).toThrow('locked')
})

it('preserves ramps, mute, gain and group across trims and full restoration including a ZIP reload', async () => {
  const state = fixture()
  state.clip.groupId = 'section'
  state.clip.level = { skip: 0, span: 1000, gain: 1.55, muted: true, fadeIn: 250, fadeOut: 400 }
  const moved = editTiming(state, state.clip, { start: 280, offset: 180, length: 720 })
  const part = moved.doc.tracks[0].clips[0]
  expect(part.level).toEqual({ ...state.clip.level, skip: 180 })
  for (const i of [0, 1, 500, 719])
    expect(rampAt(part.level!, i)).toBe(rampAt(state.clip.level, i + 180))
  const opened = await unpack(await archiveAsync(moved.doc, moved.media))
  const reopened = opened.doc.tracks[0].clips[0]
  expect(reopened.groupId).toBe(state.clip.groupId)
  const restored = editTiming(opened, reopened, state.clip)
  expect(restored.doc.tracks[0].clips[0]).toEqual(state.clip)
  validate(restored.doc, restored.media)
})

it('keeps fades on a slip and guards extension outside the fade anchor unless edge alignment is explicit', () => {
  const state = fixture()
  const { clip } = state
  clip.offset = 100
  clip.length = 700
  clip.level = { skip: 0, span: 700, gain: 0.6, muted: false, fadeIn: 40, fadeOut: 20 }
  const slip = editTiming(state, clip, { ...clip, offset: 130 })
  expect(slip.doc.tracks[0].clips[0].level).toBe(clip.level)
  const extend = { start: 80, offset: 0, length: 900 }
  expect(() => editTiming(state, clip, extend)).toThrow('fades')
  expect(editTiming(state, clip, extend, true).doc.tracks[0].clips[0].level).toEqual({ ...clip.level, span: 900 })
  expect(() => editTiming(state, clip, { ...extend, length: 59 }, true)).toThrow('Shorten')
})

it('requires both printed and dry asset windows, preserves processing offset and restores dry audio precisely', async () => {
  const state = fixture()
  state.clip.offset = 20
  state.clip.length = 600
  const printed = printRack(state, state.clip, [new Float32Array(600)], { version: 1, rack: { ...rackDefaults, mid: 3 } })
  const clip = printed.doc.tracks[0].clips[0]
  const cut = editTiming(printed, clip, { start: 15, offset: 53, length: 347 })
  const next = cut.doc.tracks[0].clips[0]
  expect(next.processing).toBe(clip.processing)
  expect(next.processing?.offset).toBe(20)
  expect((await drySound(cut, next))[0]).toEqual(state.source.slice(73, 420))
  expect(restoreDry(cut, next).doc.tracks[0].clips[0].offset).toBe(73)
  expect(sourceLength(printed.media, clip)).toBe(600)
  expect(() => editTiming(printed, clip, { ...clip, length: 601 })).toThrow(/source/i)
  printed.media.set('audio', diskCopy([new Float32Array(500)]))
  expect(sourceLength(printed.media, clip)).toBe(480)
  expect(() => editTiming(printed, clip, { ...clip, length: 481 })).toThrow()
  printed.media.delete('audio')
  expect(() => editTiming(printed, clip, clip)).toThrow('dry source')
})

it('slips linked clips by the intersection of their handles and preserves fixed fades, IDs, automation and ZIP audio',async()=>{
  const {doc,clip,media}=fixture()
  const state={doc:addTake(doc,'audio','Two',330,500),media}
  const [first,second]=state.doc.tracks
  const other=second.clips[0]
  clip.groupId=other.groupId='cue'
  clip.offset=200
  clip.length=700
  clip.level={skip:120,span:1000,gain:.6,muted:false,fadeIn:220,fadeOut:270}
  other.offset=50
  first.automation=[{frame:3,gain:1},{frame:90,gain:.25}]
  const selected=new Set([other.id])
  const plan=slipWindow(state,selected,other.id,true)
  expect(plan).toMatchObject({min:-50,max:100})
  expect(slipDragDelta(plan,80)).toBe(-50)
  expect(slipDragDelta(plan,-600)).toBe(100)
  expect(slipDragDelta(plan,31)).toBe(-31)
  for(const delta of [-51,0,101,1.5,NaN])
    expect(()=>slipSources(state,selected,other.id,true,delta)).toThrow(/available/)
  const {next,ids}=slipSources(state,selected,other.id,true,-50)
  expect(ids).toEqual([other.id,clip.id])
  expect(next.doc.tracks[0].clips[0]).toEqual({...clip,offset:150})
  expect(next.doc.tracks[1].clips[0]).toEqual({...other,offset:0})
  expect(next.doc.tracks[0].automation).toBe(first.automation)
  expect(next.doc.tracks[0].clips[0].level).toBe(clip.level)
  expect(next.media).toBe(media)
  expect(clip.offset).toBe(200)
  expect(other.offset).toBe(50)
  const saved=await unpack(await archiveAsync(next.doc,next.media))
  expect(saved.doc.tracks.map(t=>t.clips[0].offset)).toEqual([150,0])
  expect(saved.doc.tracks[0].clips[0].groupId).toBe('cue')
  expect(saved.doc.tracks[0].automation).toEqual(first.automation)
  expect(slipSources(state,selected,other.id,false,350).next.doc.tracks[0]).toBe(first)
  clip.locked=true
  expect(()=>slipSources(state,selected,other.id,true,1)).toThrow(/Unlock/)
  expect(()=>slipSources(state,new Set([clip.id,'missing']),clip.id,false,1)).toThrow(/current/)
})

it('rejects slip on a full source, a pad, pattern or protected desktop print before moving any selection',()=>{
  const state=fixture()
  const {clip,doc}=state
  const slip=()=>slipSources(state,new Set([clip.id]),clip.id,true,1)
  expect(slip).toThrow(/Trim/)
  clip.length=500
  doc.pads=emptyBank()
  doc.pads[1]={id:clip.id,shift:0,gain:1,loop:false}
  expect(slip).toThrow(/pad 2/)
  delete doc.pads
  clip.pattern={version:1,voice:'keys',tempo:120,bars:1,notes:[]}
  expect(slip).toThrow(/audio clips only/)
  delete clip.pattern
  doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:doc.tracks[0].id}
  expect(slip).toThrow(/locked/)
  expect(clip.offset).toBe(0)
})

it('retains dry and rendered windows during a partial slip of a printed effect',async()=>{
  const state=fixture()
  state.clip.offset=130
  state.clip.length=800
  const printed=printRack(state,state.clip,[new Float32Array(800)],{version:1,rack:{...rackDefaults,mid:3}})
  const clip=printed.doc.tracks[0].clips[0]
  const cut=editTiming(printed,clip,{start:500,offset:105,length:400})
  const {next}=slipSources(cut,new Set([clip.id]),clip.id,true,295)
  const final=next.doc.tracks[0].clips[0]
  expect(final.processing).toBe(clip.processing)
  expect(final).toMatchObject({offset:400,start:500,length:400})
  expect((await drySound(next,final))[0]).toEqual(state.source.slice(530,930))
  expect(restoreDry(next,final).doc.tracks[0].clips[0].offset).toBe(530)
})

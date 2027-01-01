import { expect, it } from 'vitest'
import { allEditable, copyClips, cursorTargets, editClips, moveClipsTo, pasteClips, healSplit, repeatSelection } from './selection'
import { addTake, blank, edit, FRAME_LIMIT, type Media, RATE, validate } from '../session'
import { archive, unpack } from '../archive'
import { rackDefaults } from '../process/rack'
import type { Grid } from './grid'
import { reviewTake } from './cues'
import { splitAtTransients } from '../clipAudio'
import { emptyBank } from '../instruments/padSchema'

const grid: Grid = { tempo: 120, meter: { numerator: 4, denominator: 4 }, division: 'beat', snap: false, musical: false }

function fixture() {
  const media: Media = new Map([
    ['print', [new Float32Array(10000)]],
    ['dry', [new Float32Array(8000)]],
    ['wet', [new Float32Array(4000)]],
    ['other', [new Float32Array(2500)]],
  ])
  let doc = addTake(blank(), 'print', 'Desktop print', 0, 10000)
  doc.desktop = { version: 1, projectHash: 'a'.repeat(64), trackId: doc.tracks[0].id }
  doc = addTake(doc, 'wet', 'Guitar', 100, 4000)
  doc = edit(doc, doc.tracks[1].clips[0].id, 'trim-start', 250)
  doc.tracks[1].clips[0].processing = { name: 'Original', preset: { version: 1, rack: rackDefaults }, dry: 'dry', offset: 500 }
  doc = addTake(doc, 'other', 'Vocal', 550, 2500)
  validate(doc, media)
  return { doc, media }
}

it('anchors the complete clipboard to a reviewed row and unsnapped frame without moving existing strips',()=>{
  const state=fixture(),{doc}=state
  const picked=copyClips(state,new Set(allEditable(doc)))
  const [print,first,last]=doc.tracks
  expect(cursorTargets(doc,picked,first)).toEqual([first.id,last.id])
  expect(cursorTargets(doc,picked)).toEqual([null,null])
  expect(()=>cursorTargets(doc,picked,print)).toThrow(/locked/)
  expect(()=>cursorTargets(doc,picked,{...last})).toThrow(/changed/)
  expect(()=>cursorTargets(blank(),picked)).toThrow(/different project/)
  const targets=cursorTargets(doc,picked,last)
  expect(targets).toEqual([last.id,null])
  for(const at of [-1,NaN,3001.5,FRAME_LIMIT])
    expect(()=>pasteClips(state,picked,at,targets)).toThrow(/timeline/)
  expect(()=>pasteClips(state,picked,1600,targets)).toThrow(/overlaps/)
  const {state:next}=pasteClips(state,picked,4501,targets)
  expect(next.doc.tracks[0]).toBe(print)
  expect(next.doc.tracks[1]).toBe(first)
  expect(next.doc.tracks[2].clips[0]).toBe(last.clips[0])
  expect(next.doc.tracks[2].clips[1]).toMatchObject({start:4501,offset:150,processing:{dry:'dry'}})
  expect(next.doc.tracks[3].clips[0]).toMatchObject({start:4801,asset:'other'})
  expect(next.media.get('wet')).toBe(state.media.get('wet'))
})

it('cuts and pastes across channels with original offsets, channel order and source references', async () => {
  const state = fixture()
  const ids = new Set(allEditable(state.doc))
  expect(ids.size).toBe(2)
  const picked = copyClips(state, ids)
  expect([...picked.media.keys()]).toEqual(['dry', 'wet', 'other'])
  const cut = editClips(state, ids, 'delete', 0, grid)
  expect([...cut.state.media.keys()]).toEqual(['print'])
  const saved = pasteClips(cut.state, picked, RATE, false)
  expect(saved.state.doc.tracks.map(t => t.id)).toEqual(state.doc.tracks.map(t => t.id))
  expect(saved.ids.some(id => ids.has(id))).toBe(false)
  expect(saved.state.doc.tracks[1].clips[0]).toMatchObject({ start: RATE, offset: 150, processing: { offset: 500 } })
  expect(saved.state.doc.tracks[2].clips[0].start).toBe(RATE + 300)
  expect(saved.state.media.get('dry')).toBe(state.media.get('dry'))
  expect(saved.state.doc.tracks[0]).toBe(state.doc.tracks[0])
  const roundTrip = await unpack(archive(saved.state.doc, saved.state.media))
  expect(roundTrip.doc.tracks[1].clips[0]).toMatchObject({ start: RATE, offset: 150, processing: { offset: 500 } })
})

it('refuses unavailable clips, locked prints, unrelated projects, overlaps, negative starts and excessive lengths', () => {
  const state = fixture()
  const ids = new Set(allEditable(state.doc))
  const before = structuredClone(state)
  const picked = copyClips(state, ids)
  expect(() => copyClips(state, new Set(['unknown']))).toThrow(/Select editable/)
  expect(() => editClips(state, new Set([state.doc.tracks[0].clips[0].id]), 'delete', 0, grid)).toThrow(/locked/)
  expect(() => pasteClips({ ...state, doc: blank() }, picked, 0, false)).toThrow(/different project/)
  expect(() => pasteClips(state, picked, 1024, false)).toThrow(/overlaps/)
  expect(() => pasteClips(state, picked, FRAME_LIMIT - 1, true)).toThrow(/timeline/)
  expect(() => editClips(state, ids, 'earlier', 0, grid)).toThrow(/timeline/)
  expect(state).toEqual(before)
})

it('keeps group timing intact, updates only crossing clips and applies alignment atomically', () => {
  const state = fixture()
  const ids = new Set(allEditable(state.doc))
  const split = editClips(state, ids, 'split', 400, grid)
  expect(split.state.doc.tracks.map(t => t.clips.length)).toEqual([1, 2, 1])
  expect(split.state.doc.tracks[1].clips[1]).toMatchObject({ start: 400, offset: 300, processing: { offset: 500 } })
  const snapped = editClips(state, ids, 'later', 0, { ...grid, snap: true })
  expect(snapped.state.doc.tracks.slice(1).map(t => t.clips[0].start)).toEqual([24000, 24300])
  const aligned = editClips(state, ids, 'align-end', RATE, grid)
  expect(aligned.state.doc.tracks.slice(1).map(t => t.clips[0].start)).toEqual([RATE - 3850, RATE - 2500])
  const duplicate = editClips(state, ids, 'duplicate', 0, grid)
  expect(duplicate.state.doc.tracks.slice(1).map(t => t.clips[1].start)).toEqual([4100, 4400])
  const copy = pasteClips(state, copyClips(state, ids), 0, true)
  expect(copy.state.doc.tracks).toHaveLength(5)
  expect(copy.state.media.size).toBe(4)
  expect(copy.state.doc.tracks.at(-2)!.id).not.toBe(state.doc.tracks[1].id)
})

it('joins through a fade on a trimmed rack print after archive round trip',async()=>{
  const state=fixture()
  const c=state.doc.tracks[1].clips[0]
  c.level={fadeIn:800,fadeOut:300,gain:.7,muted:false,skip:50,span:4000}
  const split=editClips(state,new Set([c.id]),'split',251,grid)
  const saved=await unpack(await archive(split.state.doc,split.state.media))
  const first=saved.doc.tracks[1].clips[0]
  const joined=healSplit(saved,first.id)
  const whole=joined.state.doc.tracks[1].clips[0]
  expect(whole.length).toBe(c.length)
  expect(whole.level).toEqual(c.level)
  expect(whole.processing?.dry).toBe(first.processing?.dry)
  const right=saved.doc.tracks[1].clips[1]
  right.locked=true
  expect(()=>healSplit(saved,first.id)).toThrow(/Unlock/)
  right.locked=false
  right.level!.gain=.6
  expect(()=>healSplit(saved,first.id)).toThrow(/different/)
})
it('repeats without copying source media and rejects joining rewound sources',()=>{
  const state=fixture()
  const ids=new Set(allEditable(state.doc))
  const result=repeatSelection(state,ids,3)
  expect(result.ids).toHaveLength(6)
  expect(result.state.media.get('wet')).toBe(state.media.get('wet'))
  expect(result.state.doc.tracks[2].clips.map(c=>c.start)).toEqual([550,4400,8250,12100])
  expect(()=>healSplit(result.state,[...ids][0])).toThrow(/continuous/)
  expect(()=>repeatSelection(state,ids,1.5)).toThrow(/repeats/)
  expect(state.doc.tracks[1].clips).toHaveLength(1)
})

it('maps copied rows explicitly, keeping independent mix controls, group relationships, offsets and original audio', async () => {
  const state=fixture()
  const [print,guitar,vocal]=state.doc.tracks
  guitar.clips[0].groupId=vocal.clips[0].groupId='live'
  guitar.volume=.7
  vocal.volume=.3
  const picked=copyClips(state,new Set(allEditable(state.doc)))
  const paste=pasteClips(state,picked,RATE,[vocal.id,guitar.id])
  const [reference,a,b]=paste.state.doc.tracks
  expect(reference).toBe(print)
  expect(a.volume).toBe(.7)
  expect(b.volume).toBe(.3)
  expect(a.clips[1]).toMatchObject({start:RATE+300,asset:'other'})
  expect(b.clips[1]).toMatchObject({start:RATE,asset:'wet',offset:150,processing:{dry:'dry',offset:500}})
  expect(b.clips[1].groupId).toBeTruthy()
  expect(b.clips[1].groupId).not.toBe('live')
  expect(b.clips[1].groupId).toBe(a.clips[1].groupId)
  expect(paste.ids).toEqual([b.clips[1].id,a.clips[1].id])
  expect(paste.state.media.get('dry')).toBe(state.media.get('dry'))
  expect(guitar.clips).toHaveLength(1)
  expect(vocal.clips).toHaveLength(1)
  const reloaded=await unpack(archive(paste.state.doc,paste.state.media))
  expect(reloaded.doc.tracks[2].clips[1]).toMatchObject({asset:'wet',offset:150,processing:{dry:'dry'}})
})

it('permits a new channel and an existing channel after cut without reviving the removed channel', () => {
  const state=fixture()
  const ids=new Set(allEditable(state.doc))
  const picked=copyClips(state,ids)
  const cut=editClips(state,new Set([state.doc.tracks[1].clips[0].id]),'delete',0,grid)
  const result=pasteClips(cut.state,picked,RATE,[cut.state.doc.tracks[1].id,null])
  const [,vocal,added]=result.state.doc.tracks
  expect(vocal.clips[1].asset).toBe('wet')
  expect(added.clips[0].start).toBe(RATE+300)
  expect(state.doc.tracks.some(t=>t.id===added.id)).toBe(false)
  expect(result.state.media.get('dry')).toBe(state.media.get('dry'))
})

it('rejects stale, protected, duplicate, missing, over-limit or colliding target rows as a batch', () => {
  const state=fixture()
  const [print,a,b]=state.doc.tracks.map(t=>t.id)
  const picked=copyClips(state,new Set(allEditable(state.doc)))
  const paste=(targets:(string|null)[],at=RATE)=>pasteClips(state,picked,at,targets)
  expect(()=>paste([print,b])).toThrow(/locked/)
  expect(()=>paste(['gone',b])).toThrow(/missing/)
  expect(()=>paste([a,a])).toThrow(/different destination/)
  expect(()=>paste([a])).toThrow(/each track/)
  expect(()=>paste([null,b],0)).toThrow(/Source 2.*overlaps/)
  expect(()=>paste([a,b],FRAME_LIMIT)).toThrow(/timeline/)
  expect(state.doc.tracks.map(t=>t.clips.length)).toEqual([1,1,1])
  state.doc.tracks[2].layers=true
  expect(paste([null,b],0).state.doc.tracks[2].clips).toHaveLength(2)
  state.doc.tracks.push(...Array.from({length:29},(_,i)=>({...state.doc.tracks[1],id:'empty-'+i,clips:[]})))
  expect(()=>paste([a,null])).toThrow(/32-track/)
})

it('checks the combined 512-clip ceiling before allocating new clip identities', () => {
  const state=fixture()
  const picked=copyClips(state,new Set(allEditable(state.doc)))
  const original=state.doc.tracks[1].clips[0]
  state.doc.tracks[1].clips.push(...Array.from({length:508},(_,i)=>({...original,start:(i+1)*RATE,id:'more-'+i})))
  expect(()=>pasteClips(state,picked,0,[null,null])).toThrow(/512-clip/)
})

it('swaps entire rows in place with stable clip IDs, dry sources and destination controls',async()=>{
  const state=fixture()
  const [,a,b]=state.doc.tracks
  a.volume=.5
  b.muted=true
  const picked=copyClips(state,new Set(allEditable(state.doc)))
  const moved=moveClipsTo(state,picked,picked.start,[b.id,a.id])
  expect(moved.ids).toEqual([a.clips[0].id,b.clips[0].id])
  expect(moved.state.doc.tracks[1]).toEqual({...a,clips:b.clips})
  expect(moved.state.doc.tracks[2]).toEqual({...b,clips:a.clips})
  expect(moved.state.media.get('dry')).toBe(state.media.get('dry'))
  const saved=await unpack(archive(moved.state.doc,moved.state.media))
  expect(saved.doc.tracks[2].clips[0]).toMatchObject({id:a.clips[0].id,asset:'wet',processing:{dry:'dry',offset:500}})
  expect(a.clips[0].asset).toBe('wet')
})

it('moves to a fresh track without removing source mixer channels, accepts no stale, locked or conflicting edits',()=>{
  const state=fixture()
  const [print,a,b]=state.doc.tracks
  const item=a.clips[0]
  const picked=copyClips(state,new Set([item.id]))
  const to=(id:string|null)=>moveClipsTo(state,picked,picked.start,[id])
  expect(()=>to(print.id)).toThrow(/locked/)
  expect(()=>to(a.id)).toThrow(/another track/)
  expect(()=>to(b.id)).toThrow(/overlaps/)
  const moved=to(null)
  expect(moved.state.doc.tracks[1]).toEqual({...a,clips:[]})
  expect(moved.state.doc.tracks[3].clips).toEqual([item])
  expect(moved.state.doc.tracks[3].id).not.toBe(a.id)
  expect(()=>moveClipsTo(moved.state,picked,0,[null])).toThrow(/changed/)
  item.locked=true
  expect(()=>to(null)).toThrow(/Unlock/)
})

it('keeps assigned pad windows intact during source edits and leaves non-crossing selections alone', () => {
  const state = fixture()
  const {doc} = state
  const clip = doc.tracks[2].clips[0]
  doc.pads = emptyBank()
  doc.pads[0] = doc.pads[15] = {id:clip.id,shift:0,gain:1,loop:false}
  const before = structuredClone(state)
  const selected = new Set(allEditable(doc))
  for (const action of ['delete','split','trim-start','trim-end'] as const)
    expect(() => edit(doc,clip.id,action,800)).toThrow(/reassign pads 1, 16/)
  for (const action of ['delete','split'] as const)
    expect(() => editClips(state,selected,action,800,grid)).toThrow(/reassign pads 1, 16/)
  expect(() => splitAtTransients(state,clip.id,[150])).toThrow(/reassign pads 1, 16/)
  expect(state).toEqual(before)
  const other = editClips(state,selected,'split',clip.start,grid).state
  expect(other.doc.tracks[1].clips).toHaveLength(2)
  expect(other.doc.tracks[2].clips).toEqual([clip])
  expect(copyClips(state,selected).rows).toHaveLength(2)
  const moved = editClips(state,selected,'move',2000,grid).state
  expect(moved.doc.tracks[2].clips[0]).toEqual({...clip,start:2300})
  const duplicate = editClips(state,selected,'duplicate',0,grid).state
  expect(duplicate.doc.pads).toEqual(doc.pads)
  const copy = duplicate.doc.tracks[2].clips[1]
  expect(copy.id).not.toBe(clip.id)
  expect(edit(duplicate.doc,copy.id,'trim-end',copy.start+100).tracks[2].clips[1].length).toBe(100)
  expect(state).toEqual(before)
})

it('protects both sides of a join and names the exact reviewed or alternate dialogue assignment', () => {
  const state = fixture()
  const clip = state.doc.tracks[2].clips[0]
  const doc = edit(state.doc,clip.id,'split',800)
  const [left,right] = doc.tracks[2].clips
  const cue = {id:'review',text:'Voice',from:540,to:3000}
  const other = doc.tracks[1].clips[0]
  const reviewed = {...state,doc}
  doc.cues = [{...cue,take:reviewTake(cue,left)}]
  expect(() => healSplit(reviewed,left.id)).toThrow(/Clear approval on dialogue cue 1/)
  expect(() => edit(doc,left.id,'trim-start',640)).toThrow(/Clear approval/)
  doc.cues = [{...cue,take:reviewTake(cue,other),alternates:[reviewTake(cue,right)]}]
  const before = structuredClone(reviewed)
  const reason = /Forget alternate 1 on dialogue cue 1/
  expect(() => healSplit(reviewed,left.id)).toThrow(reason)
  expect(() => editClips(reviewed,new Set([left.id,right.id]),'delete',0,grid)).toThrow(reason)
  expect(() => splitAtTransients(reviewed,right.id,[100])).toThrow(reason)
  expect(() => edit(doc,right.id,'split',950)).toThrow(reason)
  expect(reviewed).toEqual(before)
  delete doc.cues
  expect(healSplit(reviewed,left.id).state.doc.tracks[2].clips).toEqual([clip])
})

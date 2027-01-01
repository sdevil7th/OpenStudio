import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { blank, end, FRAME_LIMIT, PROJECT_LIMIT, readFrames, TRACK_LIMIT } from '../session'
import { readMidi, type MidiSong } from './midi'
import { atStep, emptyPattern, patternFrames, localStep, type Pattern } from './pattern'
import { VoiceBank } from './render'
import { factoryStudio } from './starters'
import {
  arrangeSong, hasSessionMidi, materializeSequence, repeatPattern, sessionMidi,
  type ArrangementContext, type Choice, type Sequence,
} from './arrange'

const bank = new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm', import.meta.url))))
const pattern: Pattern = { ...emptyPattern(), notes:[{ pitch:60, velocity:70, step:0, length:3 }] }
function context(): ArrangementContext {
  return { frame:0, state:{doc:blank(),media:new Map()}, budget:PROJECT_LIMIT,
    commit:async () => { throw Error('Must not publish while rendering') } }
}
function create(c:ArrangementContext, plan:Sequence) {
  return materializeSequence(c,plan,async p => bank.renderPattern(p),new AbortController().signal,() => {})
}
function note(step:number, pitch:number, length=1) {
  return { start:24*step, end:24*(step+length), pitch, velocity:96 }
}
function fixture():MidiSong {
  return { ppq:96, bars:5, tempos:[{tick:0,micros:500000}], parts:[
    { track:1, channel:1, name:'Private', voice:'organ', notes:[note(63,72,4)] },
    { track:2, channel:10, name:'Private kit', voice:'drums', notes:[note(66,42)] },
  ] }
}
const choices:Choice[] = [{index:0,voice:'organ'},{index:1,voice:'drums'}]

it('compiles a full multipart song with gaps and boundary holds, then survives ZIP and MIDI round trips', async () => {
  const c = context()
  const plan = arrangeSong(c,fixture(),choices)
  expect(plan).toMatchObject({ bars:5, clips:3, adjusted:0, divided:1 })
  const {snapshot:{doc,media},selected} = await create(c,plan)
  expect(c.state.doc.tracks).toEqual([])
  expect(c.state.media.size).toBe(0)
  expect(selected).toBe(doc.tracks[0].clips[0].id)
  expect(doc.tracks[0].clips[1].start).toBe(atStep(120,64))
  expect(doc.tracks[1].clips[0].start).toBe(atStep(120,64))
  expect(doc.tracks[1].name).not.toContain('Private')
  expect(end(doc)).toBe(atStep(120,80))
  const restored = await unpack(await archiveAsync(doc,media))
  expect(restored.doc.tracks.map(t=>t.clips.map(c=>c.pattern))).toEqual(doc.tracks.map(t=>t.clips.map(c=>c.pattern)))
  expect(hasSessionMidi(restored.doc)).toBe(true)
  restored.doc.tracks[0].name = 'Private'
  restored.doc.tracks[0].muted = true
  const file = sessionMidi(restored.doc)
  expect(await file.text()).not.toContain('Private')
  const song = await readMidi(file)
  expect(song).toMatchObject({ bars:5, ppq:960, parts:[
    {voice:'organ', channel:1, notes:[{start:63*240,end:64*240},{start:64*240,end:67*240}]},
    {voice:'drums', channel:10, notes:[{start:66*240,end:67*240}]},
  ] })
  expect(arrangeSong(c,song,choices).divided).toBe(0)
})

it('rounds hundreds of repeats against absolute frames, preserving phase in editable recipes', async () => {
  const c = context()
  c.frame = 7341
  const plan = repeatPattern(c,{...pattern,tempo:137},512)
  expect(plan.sources.size).toBe(137)
  for (const [i,clip] of plan.lanes[0].segments.entries()) {
    expect(clip.start).toBe(atStep(137,i*16))
    expect(clip.start+localStep(clip.pattern,3)).toBe(atStep(137,i*16+3))
    expect(clip.start+patternFrames(clip.pattern)).toBe(atStep(137,(i+1)*16))
  }
  const { snapshot:{doc,media} } = await create(c,repeatPattern(c,{...pattern,tempo:137},3))
  expect(end(doc)).toBe(c.frame+atStep(137,48))
  const restored = await unpack(await archiveAsync(doc,media))
  expect(restored.doc.tracks[0].clips[2].pattern?.origin).toBe(32)
})

it('repeats the edited Studio tone in the print and the editable archive',async()=>{
  const c=context()
  const starter='Solo violin'
  const studio={...factoryStudio(starter),colour:.19,vibrato:.41,glide:173,release:725,gain:-17}
  const original:Pattern={...pattern,voice:'lead',starter,studio,
    notes:[{pitch:60,step:0,length:4,velocity:92},{pitch:67,step:3,length:4,velocity:106}],
    controls:[{lane:'bend',step:2,value:1920}]}
  const {snapshot:{doc,media}}=await create(c,repeatPattern(c,original,3))
  expect(media.size).toBe(1)
  const first=doc.tracks[0].clips[0]
  const [printed]=await readFrames(media.get(first.asset)!,0,first.length)
  const expected=bank.renderPattern(original)
  expect(expected.some(x=>Math.abs(x)>.001)).toBe(true)
  expect(printed.every((x,i)=>x===expected[i])).toBe(true)
  const restored=await unpack(await archiveAsync(doc,media))
  expect(restored.doc.tracks[0].clips.map(clip=>clip.pattern)).toEqual([original,original,original])
})

it('preserves custom acoustic kit controls and open-hat choking across split and repeat',async()=>{
  const c=context()
  const starter='Acoustic kit'
  const studio={...factoryStudio(starter),colour:.24,gain:-11}
  const notes=[36,46,42].map((pitch,step)=>({pitch,step,length:1,velocity:104}))
  const kit:Pattern={...emptyPattern(),voice:'drums',starter,studio,notes}
  const {snapshot:{doc,media}}=await create(c,repeatPattern(c,kit,2,true))
  const restored=await unpack(await archiveAsync(doc,media))
  expect(restored.doc.tracks).toHaveLength(2)
  for(const [i,lane] of restored.doc.tracks.entries()){
    const expected={...kit,notes:i===0?notes.slice(0,1):notes.slice(1)}
    expect(lane.clips.map(clip=>clip.pattern)).toEqual([expected,expected])
  }
})

it('renders each identical loop once and exports a time-correct trimmed view of muted clips', async () => {
  const c = context()
  c.frame = 6000
  const { snapshot:{doc,media} } = await create(c,repeatPattern(c,pattern,512))
  expect(media.size).toBe(1)
  expect(doc.tracks[0].clips).toHaveLength(512)
  expect(() => repeatPattern({...c,state:{doc,media}},pattern,1)).toThrow(/512 clips/)
  doc.tracks[0].muted = true
  const clip = doc.tracks[0].clips[0]
  doc.tracks[0].clips = [{ ...clip, offset:3000, length:6000 }]
  expect((await readMidi(sessionMidi(doc))).parts[0].notes)
    .toEqual([{pitch:60,velocity:70,start:240,end:480}])
  doc.tracks[0].clips[0].offset = 18000
  expect(hasSessionMidi(doc)).toBe(false)
  expect(() => sessionMidi(doc)).toThrow(/No editable/)
})

it('preserves a long silent tail and project tempo without rendering empty passages', async () => {
  const c = context()
  c.state.doc.tempo = 96
  const song = fixture()
  song.bars = 48
  const plan = arrangeSong(c,song,[choices[0]])
  expect(plan.trailingRest).toBe(true)
  expect(plan.clips).toBe(3)
  const {snapshot:{doc}} = await create(c,plan)
  expect(doc.tempo).toBe(96)
  expect(end(doc)).toBe(atStep(120,48*16))
  expect(doc.tracks[0].clips.at(-1)?.pattern?.notes).toEqual([])
  expect((await readMidi(sessionMidi({...doc,tempo:120}))).bars).toBe(48)
})

it('subdivides dense sections and rejects overfull bars without dropping notes', () => {
  const song = fixture()
  song.parts[0].notes = Array.from({length:129},(_,i)=>note(Math.floor(i/3),48+i%3))
  const plan = arrangeSong(context(),song,choices)
  expect(plan.lanes[0].segments.map(s=>s.pattern.notes.length)).toEqual([96,33])
  song.parts[0].notes = Array.from({length:129},(_,i)=>note(Math.floor(i/9),48+i%9))
  expect(() => arrangeSong(context(),song,choices)).toThrow(/more than 128/)
})

it('reports snap and rearticulation counts and rejects collisions or conflicting tempo events', () => {
  const song = fixture()
  song.parts[0].notes = [note(0.1,60,32)]
  expect(arrangeSong(context(),song,choices)).toMatchObject({ adjusted:1, divided:1 })
  song.parts[0].notes = [note(0,60,0.25),note(0.25,60,0.25)]
  expect(() => arrangeSong(context(),song,choices)).toThrow(/overlap/)
  song.tempos.push({tick:0,micros:400000})
  expect(() => arrangeSong(context(),song,choices)).toThrow(/Conflicting tempos/)
})

it('refuses over-budget placements and bad choices before rendering', () => {
  const c = context()
  expect(() => repeatPattern({...c,budget:100},pattern,1)).toThrow(/space/)
  expect(() => repeatPattern({...c,frame:FRAME_LIMIT},pattern,1)).toThrow(/30 minutes/)
  expect(() => repeatPattern(c,pattern,1.5)).toThrow(/repetitions/)
  expect(() => arrangeSong(c,fixture(),[choices[1],choices[1]])).toThrow(/once/)
  c.state.doc.tracks.length = TRACK_LIMIT
  expect(() => repeatPattern(c,pattern,2)).toThrow(/free tracks/)
})

it('abandons incomplete renders and cancelled jobs atomically', async () => {
  const c = context()
  const plan = arrangeSong(c,fixture(),choices)
  const controller = new AbortController()
  await expect(materializeSequence(c,plan,async () => new Float32Array(1),controller.signal,()=>{}))
    .rejects.toThrow(/Incomplete/)
  const progress:number[] = []
  await expect(materializeSequence(c,plan,async p => bank.renderPattern(p),controller.signal,done=>{
    progress.push(done)
    controller.abort()
  })).rejects.toThrow()
  expect(progress).toEqual([1])
  expect(c.state.doc.tracks).toEqual([])
  expect(c.state.media.size).toBe(0)
})

it('uses sustain for imported sequences across recipe boundaries, retaining the original key release for opt-out',async()=>{
  const song=fixture()
  song.sustain=true
  const part=song.parts[0]
  part.notes=[{...note(63,72),heldUntil:24*69}]
  const plan=arrangeSong(context(),song,choices)
  expect(plan.lanes[0].segments.map(s=>s.pattern.notes[0]?.length)).toEqual([1,5])
  const dry=arrangeSong(context(),{...song,sustain:false},choices)
  expect(dry.lanes[0].segments.map(s=>s.pattern.notes[0]?.length)).toEqual([1])
  expect(part.notes[0].end).toBe(24*64)
})

it('keeps edge hits on the pedal track and splits percussion without dropping or duplicating controls', async()=>{
  const c=context()
  const kit:Pattern={...emptyPattern(),voice:'drums',starter:'Acoustic kit',
    notes:[46,22,26,44,81,39].map((pitch,step)=>({pitch,step,length:1,velocity:103})),
    controls:[{lane:'hat',step:0,value:88}]}
  const plan=repeatPattern(c,kit,2,true)
  expect(plan.lanes).toHaveLength(3)
  const {snapshot:{doc,media}}=await create(c,plan)
  const restored=await unpack(await archiveAsync(doc,media))
  for(const lane of restored.doc.tracks) {
    expect(lane.clips).toHaveLength(2)
    for(const clip of lane.clips) {
      const pattern=clip.pattern!
      if(pattern.notes[0].pitch===46){
        expect(pattern.notes.map(n=>n.pitch)).toEqual([46,22,26,44])
        expect(pattern.controls).toEqual(kit.controls)
      }else{
        expect([39,81]).toContain(pattern.notes[0].pitch)
        expect(pattern.controls).toBeUndefined()
      }
    }
  }
})

it('retains one editable copy of pedal movement even when the split kit has no hat strikes',async()=>{
  const c=context()
  const kit:Pattern={...emptyPattern(),voice:'drums',starter:'Acoustic kit',
    notes:[81,36].map((pitch,step)=>({pitch,step,length:1,velocity:99})),
    controls:[{lane:'hat',step:0,value:41},{lane:'hat',step:7,value:126}]}
  const plan=repeatPattern(c,kit,2,true)
  expect(plan.lanes.map(lane=>lane.name)).toEqual(['Kick','Triangle'])
  const {snapshot:{doc,media}}=await create(c,plan)
  const restored=await unpack(await archiveAsync(doc,media))
  for (const [i,lane] of restored.doc.tracks.entries())
    expect(lane.clips.map(clip=>clip.pattern?.controls)).toEqual(i ? [undefined,undefined] : [kit.controls,kit.controls])
})

it('splits by the physical drum so a mute can still damp an open stroke on each repeat',()=>{
  const kit:Pattern={...emptyPattern(),voice:'drums',starter:'Acoustic kit',
    notes:[63,64,62,79,78,81,80].map((pitch,step)=>({pitch,step,length:1,velocity:103}))}
  const plan=repeatPattern(context(),kit,2,true)
  const pairs=[[63,62],[64],[79,78],[81,80]]
  expect(plan.lanes.map(lane=>lane.name)).toEqual(['High conga','Low conga','Cuica','Triangle'])
  for(const [index,lane] of plan.lanes.entries()){
    const expected=kit.notes.filter(note=>pairs[index].includes(note.pitch))
    expect(lane.segments.map(segment=>segment.pattern.notes)).toEqual([expected,expected])
  }
  expect(repeatPattern(context(),kit,1).lanes[0].segments[0].pattern).toEqual(kit)
})

it('keeps the same Acoustic kit across tempo splits even if the first segment only uses Core',()=>{
  const song:MidiSong={ppq:96,bars:4,tempos:[{tick:0,micros:500000},{tick:384,micros:600000}],
    parts:[{channel:10,track:1,name:'',voice:'drums',notes:[note(2,36),note(18,75),note(25,22)]}]}
  const plan=arrangeSong(context(),song,[{index:0,voice:'drums'}])
  const segments=plan.lanes[0].segments
  expect(segments.length).toBeGreaterThan(1)
  expect(segments.filter(s=>s.pattern.notes.length).map(s=>s.pattern.starter)).toEqual(['Acoustic kit','Acoustic kit'])
})

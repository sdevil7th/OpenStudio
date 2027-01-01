import { expect, it, vi } from 'vitest'
import { excerptFor, midiPattern, readForImport, readMidi, writeMidi } from './midi'
import { atStep, emptyPattern, patternFrames, validatePattern, type Pattern } from './pattern'

function file(tracks: number[][], { format = tracks.length > 1 ? 1 : 0, ppq = 96 } = {}) {
  return new Blob([new Uint8Array([
    77,84,104,100, 0,0,0,6, 0,format, 0,tracks.length, ppq >> 8,ppq & 255,
    ...tracks.flatMap(events => [77,84,114,107, 0,0,events.length >> 8,events.length & 255,...events]),
  ])])
}
const end = [0,255,47,0]
const tap = [0,0x90,48,73,24,0x80,48,0]
const tempo = [255,81,3,7,161,32]

it.each(['keys','bass','pluck','drums','lead','organ','bell','pad'] as const)('preserves all pattern fields and frame timing for %s', async voice => {
  const source = validatePattern({ ...emptyPattern(), bars:4, tempo:137, voice, notes:[
    { pitch:36, step:15, length:1, velocity:127 },
    { pitch:36, step:16, length:1, velocity:1 },
    { pitch:38, step:16, length:voice === 'drums' ? 1 : 16, velocity:87 },
  ] })
  const midi = writeMidi(source)
  expect(midi.type).toBe('audio/midi')
  const data = new DataView(await midi.arrayBuffer())
  expect(data.getUint16(8)).toBe(0)
  expect(data.getUint16(12)).toBe(480)
  expect(data.getUint32(18)).toBe(midi.size-22)
  const song = await readMidi(midi)
  expect(song.parts).toHaveLength(1)
  expect(song.parts[0].channel).toBe(voice === 'drums' ? 10 : 1)
  const imported = midiPattern(song, excerptFor(song,0))
  expect(imported).toEqual({pattern:source,adjusted:0,tempoRounded:false})
  expect(patternFrames(imported.pattern)).toBe(atStep(137,64))
})

it('retains track and channel boundaries and honors conductor tempo, running status and velocity-zero releases', async () => {
  const song = await readMidi(file([
    [0,255,81,3,0x09,0x27,0xc0, ...end], // 600,000 microseconds per quarter
    [0,255,3,3,65,0,66, 0,0xc3,33, 0,0x93,40,17, 24,40,0, 0,0x99,42,80,24,42,0, ...end],
    [0,0xf0,2,0x7e,0xf7, 0,0xf7,1,1, 0,0xe0,0,64, 0,0xb0,64,127, 0,0xd0,64, 0,0xa0,48,51, ...tap,...end],
  ]))
  expect(song.parts.map(p => [p.track,p.channel,p.voice,p.name])).toEqual([
    [2,4,'bass','AB'], [2,10,'drums','AB'], [3,1,'keys',''],
  ])
  const {pattern} = midiPattern(song, excerptFor(song,1))
  expect(pattern.tempo).toBe(100)
  expect(pattern.notes).toEqual([{pitch:42,velocity:80,step:1,length:1}])
})

it('quantizes absolute PPQ endpoints, reports edits and restricts selection to one excerpt', async () => {
  const song = await readMidi(file([
    [0,255,81,3,7,162,1, 18,0x90,55,61, 30,55,0, 0x8c,0x10,0x90,55,82, 24,55,0, ...end],
  ]))
  const excerpt = excerptFor(song,0)
  expect(song.bars).toBe(5)
  expect(excerpt.first).toBe(1)
  const first = midiPattern(song,excerpt)
  expect(first.pattern.notes).toEqual([{pitch:55,velocity:61,step:1,length:1}])
  expect(first.adjusted).toBe(1)
  expect(first.tempoRounded).toBe(true)
  const last = midiPattern(song,{...excerpt,first:5,bars:1})
  expect(last.pattern.notes).toEqual([{pitch:55,velocity:82,step:3,length:1}])
  expect(() => midiPattern(song,{...excerpt,first:2,bars:1})).toThrow(/No notes/)
  expect(() => midiPattern(song,{...excerpt,first:6})).toThrow(/bar/)
})

it('selects a single-tempo region, clips incoming sustained notes and reports the shorter gate', async () => {
  const song = await readMidi(file([[0,...tempo,0,144,60,100,0x83,0,255,81,3,0x09,0x27,0xc0,48,128,60,0,...end]]))
  const excerpt = excerptFor(song,0)
  expect(() => midiPattern(song,excerpt)).toThrow(/single tempo/)
  const second = midiPattern(song, { ...excerpt, first:2, bars:1 })
  expect(second.pattern.tempo).toBe(100)
  expect(second.pattern.notes).toEqual([{pitch:60,velocity:100,step:0,length:2}])
  expect(second.adjusted).toBe(1)
})

it('round-trips the full note budget at maximum length and tempo boundaries', async () => {
  for (const tempo of [50,200]) {
    const p: Pattern = { ...emptyPattern(), bars:4, tempo,
      notes:Array.from({length:128},(_,i) => ({pitch:60 + (i%2),step:Math.floor(i/2),length:1,velocity:86})) }
    const song = await readMidi(writeMidi(p))
    expect(midiPattern(song,excerptFor(song,0)).pattern).toEqual(p)
  }
})

it('rejects over-budget, out-of-range, unsupported drum and overlapping quantized notes without dropping them', async () => {
  const cases = [
    Array.from({length:129}, () => [0,144,60,40,1,60,0]).flat(),
    [0,144,20,100,24,20,0],
    [0,153,82,100,24,82,0],
    [0,144,56,80,1,56,0,2,56,70,1,56,0],
    [0,255,81,3,1,1,1,...tap],
  ]
  for (const events of cases) {
    const song = await readMidi(file([[...events, ...end]]))
    expect(() => midiPattern(song,excerptFor(song,0))).toThrow()
  }
  expect(() => writeMidi(emptyPattern())).toThrow()
})

it('rejects structural faults, unsupported timebases and malformed or unfinished notes', async () => {
  const track = [...tap,...end]
  for (const invalid of [
    file([track], {format:2}), file([track,track], {format:0}), file([track], {ppq:0x8100}),
    file([track], {ppq:0}), file([tap]), file([end]), file([[...track,0]]),
    file([[0,144,60,42,...end]]), file([[0,128,58,0,...end]]), file([[0,144,60,42,0,60,35,...end]]),
    file([[0,144,60,42,0,255,1,0,1,60,0,...end]]), file([[0,144,60,150,...end]]),
    file([[0,255,88,4,0,2,24,8,...track]]), file([[0xfe,0xfe,0xfe,0xfe,0,...track]]),
    file([[0,255,3,127,...track]]), file([[0,0xf4,1,2,...track]]),
    new Blob([file([track]),'x']), file([track]).slice(0,-2),
  ]) await expect(readMidi(invalid)).rejects.toThrow()
})

it('enforces the file budget before loading any bytes', async () => {
  const oversized = new Blob(['MThd'])
  Object.defineProperty(oversized,'size',{value:1024*1024+1})
  const read = vi.spyOn(oversized,'arrayBuffer')
  await expect(readMidi(oversized)).rejects.toThrow(/1 MiB/)
  expect(read).not.toHaveBeenCalled()
})

it('carries a separate pedal lane into a pitched part, truncating at a repeat without extending other channels or drums',async()=>{
  const song=await readMidi(file([
    [0,0xb0,64,64, 12,64,127, 84,64,63, ...end],
    [0,0x90,60,87, 24,60,0, 24,60,101, 24,60,0, ...end],
    [0,0x91,60,64, 24,60,0, ...end],
    [0,0xb9,64,127, 0,0x99,36,65, 24,36,0, 72,0xb9,64,0,...end],
  ]))
  expect(song.sustain).toBe(true)
  const excerpt=excerptFor(song,0)
  const played=midiPattern(song,excerpt).pattern
  expect(played.notes).toEqual([
    {step:0,length:2,velocity:87,pitch:60},
    {step:2,length:2,velocity:101,pitch:60},
  ])
  expect(midiPattern({...song,sustain:false},excerpt).pattern.notes.map(n=>n.length)).toEqual([1,1])
  expect(song.parts[1].notes[0].heldUntil).toBeUndefined()
  expect(song.parts[2].notes[0].heldUntil).toBeUndefined()
  const roundtrip=await readMidi(writeMidi(played))
  expect(roundtrip.sustain).toBeUndefined()
  expect(midiPattern(roundtrip,excerpt).pattern).toEqual(played)
})

it('respects pedal and note order on the same tick and controller reset, including an unreleased pedal at song end',async()=>{
  const song=await readMidi(file([[
    0,0x90,60,83, 24,60,0, 0,0xb0,64,127,
    0,0x90,62,88, 24,62,0, 24,0xb0,121,0,
    0,0x90,64,91, 24,0xb0,64,127, 0,0x80,64,0,
    24,255,47,0,
  ]]))
  expect(midiPattern(song,excerptFor(song,0)).pattern.notes.map(n=>n.length)).toEqual([1,2,2])
})

it('includes a preceding held note in an excerpt only when pedal interpretation is enabled',async()=>{
  const song=await readMidi(file([[
    0,0xb0,64,127, 0,0x90,60,80, 24,60,0, 0x83,0,0xb0,64,0,...end,
  ]]))
  const excerpt={...excerptFor(song,0),bars:1 as const,first:2}
  expect(midiPattern(song,excerpt).pattern.notes).toEqual([{pitch:60,step:0,velocity:80,length:1}])
  expect(()=>midiPattern({...song,sustain:false},excerpt)).toThrow(/No notes/)
})

it('round trips channel and key pressure while excluding unlisted controls and SysEx',async()=>{
  const source=file([[0,255,5,1,65,0,240,2,125,247,0,247,1,0,0,192,1,0,176,7,29,
    0,10,21,0,144,60,90,0,208,38,0,160,60,51,96,128,60,0,...end]])
  const song=await readMidi(source,'standard')
  expect(song.sourceEvents).toEqual({sysEx:2,otherMeta:1,programs:1,controllers:2,pressure:2})
  const {pattern}=midiPattern(song,excerptFor(song,0))
  const edited=await readMidi(writeMidi(pattern))
  expect(edited.sourceEvents).toMatchObject({sysEx:0,pressure:2,controllers:0})
  expect(edited.performance?.[0]).toEqual([{step:0,lane:'pressure',value:38}])
  expect(edited.parts[0].notes).toHaveLength(1)
  expect(edited.parts[0].notes[0].mpe).toEqual([{at:0,keyPressure:true,pressure:51,bend:0,slide:64}])
})

it('keeps the exact inspected MIDI bytes for reinterpretation and explicit original export',async()=>{
  const raw=await file([[0,0xf0,2,0x7e,0xf7,...tap,...end]]).arrayBuffer()
  const input=new File([raw],'source.mid')
  const mutable=raw.slice(0)
  const read=vi.spyOn(input,'arrayBuffer').mockResolvedValue(mutable)
  const result=await readForImport(input,'standard')
  new Uint8Array(mutable).fill(0)
  expect(result.song.sourceEvents?.sysEx).toBe(1)
  expect(result.file.name).toBe(input.name)
  expect(await result.file.arrayBuffer()).toEqual(raw)
  expect((await readMidi(result.file,'standard')).parts).toEqual(result.song.parts)
  expect(read).toHaveBeenCalledOnce()
})

it('rejects an incomplete file read even when that prefix itself parses as valid MIDI',async()=>{
  const valid=await file([[...tap,...end]]).arrayBuffer()
  const input=new File([valid,'unread'],'partial.mid')
  vi.spyOn(input,'arrayBuffer').mockResolvedValue(valid)
  await expect(readMidi(input)).rejects.toThrow(/incomplete/)
})

it('round trips all 49 Acoustic kit notes and pedal points without inventing keys or changing channels',async()=>{
  const {studioKitPitches}=await import('./studioKit')
  const {noteOn}=await import('./controllerInput')
  const src=validatePattern({...emptyPattern(),voice:'drums',starter:'Acoustic kit',bars:4,
    notes:studioKitPitches.map((pitch,step)=>({step,length:1,pitch,velocity:30+step})),
    controls:[{lane:'hat',step:0,value:105},{lane:'hat',step:34,value:48}]})
  const file=writeMidi(src)
  const bytes=new Uint8Array(await file.arrayBuffer())
  expect(Array.from(bytes.subarray(-7))).toEqual([185,4,0,0,255,47,0])
  const song=await readMidi(file)
  expect(midiPattern(song,excerptFor(song,0)).pattern).toEqual(src)
  for(const pitch of studioKitPitches) {
    const packet=Uint8Array.of(153,pitch,118)
    expect(noteOn(packet,'drums',10,src.starter)).toEqual({pitch,velocity:118})
    expect(noteOn(packet,'drums',2,src.starter)).toBeUndefined()
  }
  for(const pitch of [22,26,35,81])expect(noteOn(Uint8Array.of(153,pitch,118),'drums',10)).toBeUndefined()
  expect(noteOn(Uint8Array.of(153,23,118),'drums',10,src.starter)).toBeUndefined()
  expect(noteOn(Uint8Array.of(153,22,118),'keys',10)).toBeUndefined()
})

it('keeps CC4 on drums and pitched controllers on keys in a mixed MIDI file',async()=>{
  const blob=file([[0,185,4,91,0,185,11,110,0,153,46,99,24,137,46,0,...end],
    [0,176,4,35,0,176,11,42,...tap,...end]])
  const song=await readMidi(blob)
  const imported=song.parts.map((_,i)=>midiPattern(song,excerptFor(song,i)).pattern)
  expect(imported.find(p=>p.voice==='drums')).toMatchObject({starter:'Acoustic kit',controls:[{step:0,lane:'hat',value:91}]})
  expect(imported.find(p=>p.voice==='keys')?.controls).toEqual([{step:0,lane:'expression',value:42}])
})

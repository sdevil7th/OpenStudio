import {it,expect} from 'vitest'
import {chordMap,chordTimes,shapes,voiceChords} from './chordMap'
import {createChordTrack,diatonicProgression} from '../../src/utils/compositionHarmony'
import {blank,RATE} from '../session'
it('uses desktop regions, rejects overlaps and maps through tempo changes',()=>{
  const track=createChordTrack()
  track.regions=diatonicProgression(track,0,4)
  for(const shape of shapes){
    const pattern=voiceChords(track,120,shape)
    expect(pattern.bars).toBe(4)
    expect(pattern.notes.every(n=>n.step+n.length<=64)).toBe(true)
  }
  const times=chordTimes({...blank(),tempo:120,chords:track,tempoMarkers:[{id:'slow',frame:RATE,tempo:60}]})
  expect(times[1].from).toBe(3*RATE)
  track.regions[1].startBeat=3
  expect(()=>chordMap(track)).toThrow(/overlap/)
  track.regions[1].startBeat=253
  expect(()=>chordMap(track)).toThrow(/256 beats/)
})

it('extends or fills a whole pitched part and revoices without changing its rhythm or original notes',async()=>{
  const {suggest}=await import('./suggestions')
  const {addTake}=await import('../session')
  const doc=addTake(blank(),'melody','Melody',0,96000)
  const clip=doc.tracks[0].clips[0]
  const lane=createChordTrack()
  lane.regions=diatonicProgression(lane,0,4)
  const note={pitch:61,velocity:83,length:2,step:0}
  clip.pattern={voice:'pluck',tempo:120,bars:1,version:1,notes:[note],controls:[{lane:'expression',value:84,step:2}]}
  const prior=structuredClone(doc)
  const fill=suggest(doc,clip,lane,'Broken chords','fill')
  expect(fill.notes[0]).toEqual(note)
  expect(fill.notes.slice(1).every(n=>n.step>=2&&n.step<16)).toBe(true)
  expect(fill.notes.length).toBeGreaterThan(1)
  const extra=suggest(doc,clip,lane,'Offbeats','extend')
  expect(extra.bars).toBe(4)
  expect(extra.voice).toBe('pluck')
  expect(extra.controls).toEqual(clip.pattern.controls)
  expect(extra.notes.slice(1).every(n=>n.step>=16)).toBe(true)
  const tuned=suggest(doc,clip,lane,'Block chords','revoice')
  expect(tuned.notes).toEqual([{...note,pitch:60}])
  expect(doc).toEqual(prior)
  doc.tracks[0].clips.push({...clip,id:'other',start:120000})
  expect(()=>suggest(doc,clip,lane,'Bass line','extend')).toThrow(/overlap/)
  clip.offset=5
  expect(()=>suggest(doc,clip,lane,'Broken chords','fill')).toThrow(/whole/)
})

it('maps attacks and both note edges through tempo changes while preserving a delayed performance',async()=>{
  const {suggest}=await import('./suggestions')
  const {addTake}=await import('../session')
  const doc=addTake(blank(),'melody','Melody',0,2*RATE)
  doc.tempoMarkers=[{id:'slow',frame:RATE,tempo:60}]
  const clip=doc.tracks[0].clips[0]
  const lane=createChordTrack()
  lane.regions=diatonicProgression(lane,0,4).slice(0,1)
  const note={pitch:61,velocity:83,length:1,step:0}
  clip.pattern={voice:'pluck',tempo:120,bars:1,version:1,notes:[note]}
  const fill=suggest(doc,clip,lane,'Broken chords','fill')
  expect(fill.notes.map(n=>[n.step,n.length])).toEqual([[0,1],[2,2],[4,2],[6,2],[8,4],[12,4]])
  const extra=suggest(doc,clip,lane,'Broken chords','extend')
  expect(extra.notes.map(n=>[n.step,n.length])).toEqual([[0,1],[16,4],[20,4]])
  lane.regions[0].startBeat=3
  clip.start=2*RATE-3000
  clip.pattern.notes=[{...note,delay:60,mpe:[{at:0,bend:1,slide:4,pressure:10}]}]
  const tuned=suggest(doc,clip,lane,'Block chords','revoice')
  expect(tuned.notes).toEqual([{...clip.pattern.notes[0],pitch:60}])
  clip.start--
  expect(()=>suggest(doc,clip,lane,'Block chords','revoice')).toThrow(/outside/)
  doc.tempoMarkers[0].tempo=240
  clip.start=0
  clip.pattern.tempo=60
  clip.length=4*RATE
  expect(()=>suggest(doc,clip,lane,'Broken chords','fill')).toThrow(/too fast/)
})

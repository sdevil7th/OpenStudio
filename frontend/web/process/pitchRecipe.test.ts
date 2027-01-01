import { expect, it } from 'vitest'
import { recallWarp,readWarp } from '../warp/recipe'
import { editTime } from '../shell/timeSelection'
import { archiveAsync, unpack } from '../archive'
import { addTake, blank, edit, RATE, validate } from '../session'
import { extras, restoreSettings } from '../settings'
import { drySound, printRack, restoreDry } from './editable'
import { analyze, correct } from './pitch'
import { contourShift, displayedCurve } from './pitchMotion'
import { checkNotes, joinNote, pitchHop, readPitch, recallNotes, splitNote, type PitchRecipe } from './pitchRecipe'
import { processingMetadata, readPreset, type Preset } from './preset'
import { rackDefaults } from './rack'

const tone=(length=RATE)=>Float32Array.from({length},(_,i)=>0.15*Math.sin(i*2*Math.PI*436/RATE))
const preset:Preset={version:1,rack:rackDefaults}

function recipe():PitchRecipe {
  const curve=Array.from({length:48},(_,i)=>Math.round(15*Math.sin(i*.63)+i-24))
  return {version:1,frames:RATE,root:5,scale:'minor',strength:100,notes:[
    {start:pitchHop,stop:RATE-pitchHop,midi:69,target:73,curve,drift:70,vibrato:80,blend:8},
  ]}
}

it('keeps time and stereo links on the moving contour, respects untouched samples and bypass',()=>{
  const {notes:[note]}=readPitch(recipe())
  const input=tone()
  const left=input.slice(),right=input.map(v=>-v)
  correct([left,right],[note],100)
  expect(left.every((v,i)=>Number.isFinite(v) && v===-right[i])).toBe(true)
  expect(left.slice(0,note.start+1)).toEqual(input.slice(0,note.start+1))
  expect(left.slice(note.stop-1)).toEqual(input.slice(note.stop-1))
  expect(left.some((v,i)=>v!==input[i])).toBe(true)
  const idle=input.slice()
  correct([idle],[note],0)
  correct([idle],[{...note,bypass:true}],100)
  expect(idle.every((v,i)=>v===input[i])).toBe(true)
  const flat={...note,midi:68.8,target:68.8,curve:new Array(48).fill(25),drift:100,vibrato:100}
  expect(contourShift(flat)).toEqual(new Array(48).fill(-.25))
  expect(displayedCurve(flat,100)).toEqual(new Array(48).fill(flat.midi))
  expect(displayedCurve({...flat,bypass:true},100)).toEqual(new Array(48).fill(flat.midi+.25))
  const natural={...note,target:note.midi,drift:0,vibrato:100}
  expect(contourShift(natural).every(v=>v===0)).toBe(true)
  expect(contourShift({...natural,vibrato:0}).some(v=>v!==0)).toBe(true)
})

it('preserves non-grid contour bins through split, nested clipping and rejoining',()=>{
  const pitch=recipe(),original=structuredClone(pitch)
  const split=splitNote(pitch.notes,0,13013)
  checkNotes(split,pitch.frames)
  expect(split[1].phase).toBe(13013%pitchHop)
  expect(joinNote(split,0)).toEqual(original.notes)
  const tail=recallNotes({...pitch,notes:split},13013,18000)
  const sub=recallNotes({...pitch,notes:tail,frames:18000},749,8000)
  expect(sub).toEqual(recallNotes(pitch,13762,8000))
  expect(recallNotes(pitch,0,pitchHop)).toEqual([])
  expect(()=>recallNotes(pitch,3,pitch.frames)).toThrow()
  expect(()=>splitNote(pitch.notes,0,pitchHop*3-1)).toThrow()
  expect(()=>joinNote([split[0],{...split[1],start:14000}],0)).toThrow()
  expect(()=>joinNote([split[0],{...split[1],midi:72}],0)).toThrow()
  expect(pitch).toEqual(original)
})

it('rejects malformed notes, sparse curves, fields and overlap before any processing',()=>{
  const pitch=recipe(),n=pitch.notes[0]
  const partial=tone(RATE-791)
  expect(readPitch({...pitch,frames:partial.length,notes:analyze([partial])}).notes).toHaveLength(1)
  for (const delta of [
    {version:2},{frames:RATE*120+1},{frames:0},{root:12},{scale:'__proto__'},{notes:[]},{notes:[null]},
    {notes:[n,n]},{strength:null},{strength:101},{strength:-1},{url:''},
  ]) expect(()=>readPitch({...pitch,...delta})).toThrow()
  for (const delta of [
    {curve:undefined},{curve:null},{curve:n.curve!.slice(1)},{curve:new Array(48)},{curve:new Array(48).fill(-1201)},
    {phase:pitchHop},{phase:null},{start:-1},{stop:RATE+1},{start:23.4},{midi:Infinity},{target:NaN},
    {target:75.01},{drift:-1},{drift:101},{vibrato:201},{vibrato:null},{blend:101},{bypass:1},{unknown:true},
  ]) expect(()=>readPitch({...pitch,notes:[{...n,...delta}]})).toThrow()
  const source=tone()
  const live=source.slice()
  expect(()=>correct([live],[n,n],100)).toThrow()
  expect(()=>correct([live,live.slice(1)],[n],100)).toThrow()
  expect(()=>correct([live],[n],NaN)).toThrow()
  expect(live.every((v,i)=>v===source[i])).toBe(true)
  expect(()=>readPreset({...preset,pitch})).toThrow()
  expect(()=>processingMetadata({name:'Voice',preset,dry:'dry',offset:0,pitch:null})).toThrow()
})

function fixture(){
  const doc=addTake(blank(),'dry','Voice',48,RATE)
  const clip=doc.tracks[0].clips[0]
  const dry=tone(RATE+789)
  clip.offset=555
  const state={doc,media:new Map([['dry',[dry]]])}
  const print=printRack(state,clip,[tone()],preset,recipe())
  const split=edit(print.doc,clip.id,'split',clip.start+13013)
  return {state,dry,clip,print,split}
}

it('roundtrips one shared recipe per pair of slices, reprints from dry and restores the original offset',async()=>{
  const {dry,clip,print,split}=fixture()
  const settings=extras(split)!
  expect(settings.pitchBank).toEqual([recipe()])
  const reopened=await unpack(await archiveAsync(split,print.media))
  const [left,right]=reopened.doc.tracks[0].clips
  expect(left.processing?.pitch).toBe(right.processing?.pitch)
  const pitch=right.processing!.pitch!
  const notes=recallNotes(pitch,right.offset,right.length)
  expect(notes[0].start).toBe(0)
  const actual=await drySound(reopened,right)
  expect(actual[0]).toEqual(dry.slice(clip.offset+right.offset,clip.offset+clip.length))
  const reprint=printRack(reopened,right,[tone(right.length)],preset,{...pitch,notes,frames:right.length})
  const revised=reprint.doc.tracks[0].clips[1]
  const restored=restoreDry(reprint,revised)
  validate(restored.doc,restored.media)
  expect(restored.doc.tracks[0].clips[1].offset).toBe(clip.offset+right.offset)
  expect(restored.doc.tracks[0].clips[0]).toEqual(left)
  expect(pitch).toEqual(recipe())
  expect(clip.processing).toBeUndefined()
})

it('rejects malformed pitch-bank links, mismatched assets and edits to locked clips',()=>{
  const {state,clip,print}=fixture()
  const settings=extras(print.doc)!
  const track=settings.tracks[0],item=track.processing![0]!
  for (const pitchBank of [null,[],[null],[recipe(),recipe()],[recipe(),{...recipe(),root:3}]])
    expect(()=>restoreSettings(state.doc,{...settings,pitchBank})).toThrow()
  for (const pitchIndex of [null,undefined,1,-1,0.2,'0']) {
    const tracks=[{...track,processing:[{...item,pitchIndex}]}]
    expect(()=>restoreSettings(state.doc,{...settings,tracks})).toThrow()
  }
  expect(state.doc.tracks[0].clips[0]).toBe(clip)
  const wrong={...recipe(),frames:RATE-1}
  expect(()=>printRack(state,clip,[tone()],preset,wrong)).toThrow()
  print.doc.tracks[0].clips[0].processing!.pitch=wrong
  expect(()=>validate(print.doc,print.media)).toThrow()
  clip.locked=true
  expect(()=>printRack(state,clip,[tone()],preset,recipe())).toThrow()
  expect(clip.processing).toBeUndefined()
})

it('keeps bends aligned across trims and joins and renders only the bounded selection',()=>{
  const data=recipe(),note=data.notes[0]
  Object.assign(note,{drift:0,vibrato:100,target:note.midi,bend:note.curve!.map((_,i)=>10*i-240)})
  readPitch(data)
  const pieces=splitNote(data.notes,0,14021)
  expect(joinNote(pieces,0)).toEqual(data.notes)
  const trimmed=recallNotes(data,14021,16000)[0]
  expect(trimmed.bend).toEqual(note.bend!.slice(13,13+trimmed.curve!.length))
  const input=tone(), output=input.slice()
  correct([output],data.notes,100)
  expect(output.every(Number.isFinite)).toBe(true)
  expect(output.some((v,i)=>v!==input[i])).toBe(true)
  expect(output.slice(note.stop)).toEqual(input.slice(note.stop))
  for (const bend of [[],[...note.bend!,0],note.bend!.map(()=>601),note.bend!.map(()=>.1)]) {
    expect(()=>checkNotes([{...note,bend}],data.frames)).toThrow()
  }
})

it('preserves a correction, dry origin and complete warp through a ripple cut, repeated print and editable ZIP',async()=>{
  const {clip,print,dry}=fixture()
  const printed=print.doc.tracks[0].clips[0]
  const warp=readWarp({offset:0,semitones:2,map:[{source:0,target:0},{source:24000,target:25000},{source:RATE,target:RATE}],
    groove:{id:'g',name:'Feel',gridBeats:.5,offsets:[0,.1],velocities:[96,null]}})
  printed.warpSource=warp
  const restored=restoreDry(print,printed)
  expect(restored.doc.tracks[0].clips[0].warpSource).toEqual({...warp,offset:clip.offset})
  const full=printRack(print,printed,[tone()],preset,recipe())
  expect(full.doc.tracks[0].clips[0].warpSource).toEqual(warp)
  const cut=editTime(print,{from:clip.start+8000,to:clip.start+12000},'remove').next
  const piece=cut.doc.tracks[0].clips[1]
  expect(piece.offset).toBe(12000)
  const pitch=piece.processing!.pitch!
  const notes=recallNotes(pitch,piece.offset,piece.length)
  const cropped={...pitch,notes,frames:piece.length}
  const once=printRack(cut,piece,[tone(piece.length)],preset,cropped)
  const twice=printRack(once,once.doc.tracks[0].clips[1],[tone(piece.length)],preset,cropped)
  const reopened=await unpack(await archiveAsync(twice.doc,twice.media))
  const revised=reopened.doc.tracks[0].clips[1]
  const saved=revised.warpSource!
  expect(revised.processing!.pitch).toEqual(cropped)
  expect(saved).toEqual({...warp,dryClock:true,offset:clip.offset})
  expect(revised.processing!.offset).toBe(clip.offset+12000)
  expect(recallWarp(saved,revised.processing!.offset,revised.length)!.map)
    .toEqual([{source:0,target:0},{source:12000,target:12500},{source:36000,target:35500}])
  expect((await drySound(reopened,revised))[0]).toEqual(dry.slice(clip.offset+12000,clip.offset+RATE))
  const raw=restoreDry(reopened,revised)
  validate(raw.doc,raw.media)
  expect(raw.doc.tracks[0].clips[1].warpSource).toEqual({...warp,offset:clip.offset})
  expect(raw.doc.tracks[0].clips[1].offset).toBe(clip.offset+12000)
  expect(printed.warpSource).toBe(warp)
  expect(()=>readWarp({...saved,dryClock:'true'})).toThrow(/settings/)
  raw.doc.tracks[0].clips[1].warpSource=saved
  expect(()=>validate(raw.doc,raw.media)).toThrow(/original audio/)
  revised.warpSource={...saved,offset:1000}
  expect(()=>validate(reopened.doc,reopened.media)).toThrow(/original audio/)
})

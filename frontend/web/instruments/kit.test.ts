import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveAsync, unpack as open } from '../archive'
import { blank, PROJECT_LIMIT } from '../session'
import { materializeSequence, repeatPattern } from './arrange'
import { performed, tripletHits } from './drumTiming'
import { assignTrigger, triggerMessage, effectiveKit, factoryKit, kitFile, kitPresets, lanes, loadKit, pads, pieceParameters, readKit } from './kit'
import { readMidi } from './midi'
import { emptyPattern, localStep, validatePattern, type Pattern } from './pattern'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
import { sessionMidi } from './sessionMidi'
import { starters } from './starters'

const module=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank=new VoiceBank(module)
const starter='Studio kit'
const kit=factoryKit(starter)
const hit=(pitch:number,step:number)=>({pitch,step,length:1,velocity:92})
const fixture:Pattern={...emptyPattern(),voice:'drums',starter,kit,notes:pads.map((pitch,step)=>hit(pitch,step))}
const bytes=(a:Float32Array)=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)

it.each(kitPresets)('keeps the %s sound on every pad when applying unchanged Kit controls',starter=>{
  const stock=factoryKit(starter)
  for(const pitch of lanes){
    const selected:Pattern={...emptyPattern(),voice:'drums',starter,notes:[hit(pitch,0)]}
    const audition=bank.audition('drums',pitch,92,starter)
    const expected=bank.audition('drums',pitch,92,starter,undefined,stock)
    expect(bytes(audition).equals(bytes(expected)),`preview pad ${pitch}`).toBe(true)
    const pcm=bank.renderPattern(selected)
    const applied=bank.renderPattern({...selected,kit:stock})
    expect(bytes(pcm).equals(bytes(applied)),`full decay pad ${pitch}`).toBe(true)
    expect(pcm.some(Boolean)).toBe(true)
    expect(unpack(pack(selected))).toEqual(selected)
  }
})

it('keeps the chosen kit on extra articulations without overriding edits or anonymous triggers',()=>{
  expect(effectiveKit(undefined)).toBeUndefined()
  expect(effectiveKit('Acoustic kit')).toBeUndefined()
  expect(effectiveKit('Electronic kit',kit)).toBe(kit)
  for(const pitch of [37,44,50,53]){
    const preview=(name?:string,patch?:typeof kit)=>bytes(bank.audition('drums',pitch,92,name,undefined,patch))
    expect(preview('Electronic kit').equals(preview('Studio kit'))).toBe(false)
    expect(preview().equals(preview('Studio kit'))).toBe(true)
    expect(preview('Electronic kit',kit).equals(preview('Studio kit'))).toBe(true)
  }
})

it.each(kitPresets)('keeps factory settings with editable pads and exact JSON recall for %s',async starter=>{
  const kit=factoryKit(starter)
  const [,tuning,ambience,hihatTightness,punch,,velocityCurve]=starters[starter].controls
  expect(kit).toMatchObject({tuning,ambience,hihatTightness,punch,velocityCurve,outputGain:-11})
  kit.pieces[3].pieceTuning=2
  const values={starter,kit}
  expect(await loadKit(kitFile(values))).toEqual(values)
  for (const bars of [1,8] as const) {
    const input={...fixture,...values,bars}
    expect(unpack(pack(input))).toEqual(input)
  }
})

it('validates per-piece choice ranges, pad count and the complete compatible preset shape',async()=>{
  for (const update of [{kit:{}},{starter:'Clear lead'},{voice:'keys'},{kit:{...kit,pieces:kit.pieces.slice(1)}},
    {kit:{...kit,pieces:Array(8)}},{kit:{...kit,tuning:Infinity}},{kit:{...kit,outputGain:1}},
    {kit:{...kit,extra:true}},{kit:{...kit,pieces:kit.pieces.map(p=>({...p,pieceDecay:4.1}))}}])
    expect(()=>validatePattern({...fixture,...update})).toThrow()
  for (const [i,pad] of kit.pieces.entries()) {
    const invalid=readKit(kit)
    invalid.pieces[i]={...pad,style:pieceParameters[i].style.max+1}
    expect(()=>readKit(invalid)).toThrow(/Articulation/)
  }
  await expect(loadKit(new Blob(['{}']))).rejects.toThrow()
  await expect(loadKit(new Blob(['0'.repeat(8193)]))).rejects.toThrow()
  expect(()=>readKit(kit.pieces)).toThrow()
})

it('uses all desktop articulation variants, with no shared note state across pads',()=>{
  const outputs=new Set<string>()
  for (const [i,pitch] of pads.entries()) {
    for (let style=0;style<=pieceParameters[i].style.max;style++) {
      const current=readKit(kit)
      current.pieces[i].style=style
      const sound=bank.audition('drums',pitch,96,starter,undefined,current)
      expect(sound.every(n=>Number.isFinite(n)&&Math.abs(n)<.941)).toBe(true)
      expect(sound.some(Boolean)).toBe(true)
      outputs.add(bytes(sound.subarray(0,1000)).toString('base64'))
      const pcm=bank.renderPattern({...fixture,kit:current,notes:[{...hit(pitch,0),velocity:96}]})
      // Adding a single negative zero into the zeroed accumulator yields +0.
      expect(pcm.subarray(0,47000).findIndex((value,i)=>value!==sound[i])).toBe(-1)
      expect(Math.abs(pcm.at(-1)!)).toEqual(0)
    }
  }
  expect(outputs.size).toBe(22)
})

it('keeps piece edits local, applies every global setting and lets closed hats choke open hats',()=>{
  const play=(pitch:number,patch=kit)=>bytes(bank.audition('drums',pitch,96,starter,undefined,patch))
  for (const values of [{pieceTuning:-4},{pieceGain:-2.5},{pieceDecay:2.5},{style:2}]) {
    const edited=readKit(kit)
    Object.assign(edited.pieces[1],values)
    expect(play(38,edited).equals(play(38))).toBe(false)
    expect(play(36,edited).equals(play(36))).toBe(true)
  }
  for (const change of [{tuning:5},{ambience:.6},{punch:.9},{velocityCurve:-.8},{outputGain:-8}])
    expect(play(36,{...kit,...change}).equals(play(36))).toBe(false)
  expect(play(46,{...kit,hihatTightness:.1}).equals(play(46))).toBe(false)
  const hits=bank.renderPattern({...fixture,notes:[hit(46,0),hit(42,3)]})
  const closed=bank.renderPattern({...fixture,notes:[hit(42,3)]})
  const start=localStep(fixture,3)
  expect(bytes(hits.subarray(start)).equals(bytes(closed.subarray(start)))).toBe(true)
  expect(hits[start-1]).toEqual(0)
})

it('splits used drums at common absolute boundaries, preserves hats, MIDI and patch settings, and rejects over-budget edits',async()=>{
  const context={frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,async commit(){}}
  const p={...fixture,tempo:137.3}
  const plan=repeatPattern(context,p,2,true)
  expect(plan.clips).toBe(14)
  expect(plan.lanes.map(l=>l.name)).toEqual(['Kick','Snare','Hats','Low tom','Tom','Crash','Ride'])
  expect(plan.lanes.every(l=>l.segments[1].start===localStep(p,16))).toBe(true)
  const {snapshot}=await materializeSequence(context,plan,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  const {doc}=await open(await archiveAsync(snapshot.doc,snapshot.media))
  for (const track of doc.tracks) for (const clip of track.clips) expect(clip.pattern?.kit).toEqual(kit)
  expect(doc.tracks[2].clips[0].pattern?.notes.map(n=>n.pitch)).toEqual([42,46])
  const midi=await readMidi(sessionMidi(doc))
  expect(midi.parts).toHaveLength(7)
  expect(midi.parts.every(part=>part.channel===10)).toBe(true)
  expect(midi.parts.flatMap(part=>part.notes)).toHaveLength(16)
  expect(()=>repeatPattern({...context,budget:plan.bytes-1},p,2,true)).toThrow(/space/)
  expect(()=>repeatPattern(context,p,74,true)).toThrow(/clips/)
  expect(()=>repeatPattern(context,{...emptyPattern(),notes:[hit(60,0)]},1,true)).toThrow(/drum/)
})

it('compiles deterministic drum chance, swing and gates into audio, MIDI, hardware and restored recipes',async()=>{
  const {performed}=await import('./drumTiming')
  const {writeMidi}=await import('./midi')
  const {score}=await import('../hardware/score')
  const {addTake}=await import('../session')
  const pattern=validatePattern({...fixture,rhythm:{seed:1,swing:100},notes:[
    {...hit(36,0),hit:{chance:0,gate:80}}, {...hit(38,1),hit:{chance:100,gate:50}},
  ]})
  expect(performed(pattern)).toHaveLength(1)
  const [n]=performed(pattern)
  expect(n.step).toBeCloseTo(1.49,9)
  expect(n.length).toBeCloseTo(.255,9)
  expect(unpack(pack(pattern))).toEqual(pattern)
  const pcm=bank.renderPattern(pattern)
  const first=localStep(pattern,n.step),last=localStep(pattern,n.step+n.length)
  expect(pcm.slice(0,first).some(Boolean)).toBe(false)
  expect(pcm.slice(first,last).some(Boolean)).toBe(true)
  expect(pcm.slice(last).some(Boolean)).toBe(false)
  const doc=addTake(blank(),'sample','Kit',0,pcm.length)
  const source=doc.tracks[0]
  source.clips[0].pattern=pattern
  const zip=await open(await archiveAsync(doc,new Map([['sample',[pcm]]])))
  expect(zip.doc.tracks[0].clips[0].pattern).toEqual(pattern)
  for(const midi of [writeMidi(pattern),sessionMidi(doc)]){
    const song=await readMidi(midi)
    const notes=song.parts[0].notes
    expect(notes).toHaveLength(1)
    expect(notes[0].pitch).toBe(38)
    expect(notes[0].start).toBe(Math.round(song.ppq*1.49/4))
    expect(notes[0].end).toBe(Math.round(song.ppq*1.745/4))
  }
  const settings={tracks:new Map([[source.id,{channel:10,transpose:0,program:0,externalOnly:false}]]),clock:'off' as const,offset:0}
  const sent=Array.from(score(doc,settings,0,pcm.length).events).filter(p=>[8,9].includes(p.data[0]>>4))
  expect(sent.map(p=>[p.frame,p.data[1]])).toEqual([[first,38],[last,38]])
})
it('keeps probabilistic hits stable for both halves of a long kit and rejects invalid recipes',async()=>{
  const {performed}=await import('./drumTiming')
  const rhythm={swing:64,seed:42}
  const pattern=validatePattern({...fixture,bars:8,rhythm,
    notes:Array.from({length:128},(_,step)=>({...hit(36,step),hit:{chance:50,gate:100}}))})
  const notes=performed(pattern)
  expect(notes.length).toBeGreaterThan(32)
  expect(notes.length).toBeLessThan(100)
  expect(notes.some(n=>n.step>=64)).toBe(true)
  expect(performed(unpack(pack(pattern)))).toEqual(notes)
  expect(performed({...pattern,rhythm:{...rhythm,seed:41}})).not.toEqual(notes)
  expect(()=>validatePattern({...pattern,rhythm:{...rhythm,swing:101}})).toThrow()
  expect(()=>validatePattern({...emptyPattern(),rhythm})).toThrow()
  expect(()=>validatePattern({...pattern,notes:[{...hit(38,0),hit:{chance:-1,gate:30}}]})).toThrow()
  expect(()=>unpack({...pack(pattern),timing:btoa('abcabc')})).toThrow()
})

it('swaps controller notes without changing MIDI file pitches or losing releases',async()=>{
  const kit=assignTrigger(factoryKit(starter),0,38)
  expect(kit.triggers?.slice(0,2)).toEqual([38,36])
  expect(triggerMessage(Uint8Array.of(153,38,90),kit)).toEqual(Uint8Array.of(153,36,90))
  expect(triggerMessage(Uint8Array.of(137,38,0),kit)).toEqual(Uint8Array.of(137,36,0))
  expect(triggerMessage(Uint8Array.of(153,40,90),kit)).toBeNull()
  expect(assignTrigger(kit,0,36).triggers).toBeUndefined()
  expect(await loadKit(kitFile({starter,kit}))).toEqual({starter,kit})
  expect(unpack(pack({...fixture,kit})).kit).toEqual(kit)
  expect(()=>readKit({...kit,triggers:pads.map(()=>38)})).toThrow(/unique/)
})

it('inserts exactly timed triplet attacks, protecting occupied pads and swing',()=>{
  const pattern={...fixture,notes:[hit(36,0)]}
  const {notes}=tripletHits(pattern,new Set(pattern.notes))
  const next=unpack(pack(validatePattern({...pattern,notes})))
  expect(performed(next).map(n=>Math.round(120*n.step))).toEqual([0,160,320])
  const full={...hit(36,0),hit:{chance:100,gate:100}}
  const expanded=tripletHits({...pattern,notes:[full]},new Set([full]))
  expect(performed({...pattern,notes:expanded.notes}).map(n=>Math.round(120*n.step))).toEqual([0,160,320])
  const short={...full,hit:{chance:100,gate:50}}
  expect(()=>tripletHits({...pattern,notes:[short]},new Set([short]))).toThrow(/gates/)
  expect(()=>tripletHits(next,new Set(next.notes))).toThrow(/empty steps/)
  expect(()=>tripletHits({...pattern,rhythm:{swing:40,seed:1}},new Set(pattern.notes))).toThrow(/swing/)
})

it('renders extra GM lanes with the parent kit and keeps their note numbers across MIDI and project exchange',async()=>{
  const {writeMidi}=await import('./midi')
  const notes=[37,44,50,53].map((pitch,step)=>hit(pitch,step))
  const pattern=validatePattern({...fixture,notes,rhythm:{swing:0,seed:1}})
  const legacy=validatePattern({...emptyPattern(),voice:'drums',notes})
  for(const [i,parent] of [38,42,45,51].entries()){
    const pitch=notes[i].pitch
    const sample=bank.audition('drums',pitch,85,starter,undefined,kit)
    expect(sample.some(Boolean)).toBe(true)
    expect(bytes(sample).equals(bytes(bank.audition('drums',parent,85,starter,undefined,kit)))).toBe(false)
    expect(bank.renderPattern({...legacy,notes:[hit(pitch,0)]}).some(Boolean)).toBe(true)
  }
  expect(performed(pattern).map(n=>n.pitch)).toEqual([37,44,50,53])
  expect(unpack(pack(pattern))).toEqual(pattern)
  const midi=await readMidi(writeMidi(pattern))
  expect(midi.parts[0].notes.map(n=>n.pitch)).toEqual([37,44,50,53])
  expect(triggerMessage(Uint8Array.of(153,44,90),assignTrigger(kit,0,44))).toEqual(Uint8Array.of(153,36,90))
  expect(triggerMessage(Uint8Array.of(153,44,90),assignTrigger(kit,0,40))).toEqual(Uint8Array.of(153,44,90))
  const context={frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,async commit(){}}
  const split=repeatPattern(context,{...fixture,notes:[hit(46,0),hit(44,4),hit(42,8)]},1,true)
  expect(split.lanes.map(l=>l.name)).toEqual(['Hats'])
  const hits=bank.renderPattern({...fixture,notes:[hit(46,0),hit(44,3)]})
  const pedal=bank.renderPattern({...fixture,notes:[hit(44,3)]})
  expect(bytes(hits.slice(localStep(fixture,3))).equals(bytes(pedal.slice(localStep(fixture,3))))).toBe(true)
})

it('unlinks four extra articulations without changing PCM and preserves custom MIDI trigger ownership',async()=>{
  const {independentKit}=await import('./kit')
  const prior=assignTrigger(kit,0,44)
  const extended=independentKit(prior)
  expect(extended.pieces).toHaveLength(12)
  expect(new Set(extended.triggers).size).toBe(12)
  expect(triggerMessage(Uint8Array.of(153,44,90),extended)).toEqual(Uint8Array.of(153,36,90))
  expect(triggerMessage(Uint8Array.of(153,36,90),extended)).toEqual(Uint8Array.of(153,44,90))
  const notes=lanes.map((pitch,i)=>hit(pitch,i))
  const before=bank.renderPattern({...fixture,notes,kit:prior})
  expect(bytes(bank.renderPattern({...fixture,notes,kit:extended})).equals(bytes(before))).toBe(true)
  extended.pieces[11].pieceGain=-18
  const changed=bank.renderPattern({...fixture,notes,kit:extended})
  expect(bytes(changed).equals(bytes(before))).toBe(false)
  expect(kit.pieces[7].pieceGain).toBe(0)
  const next=assignTrigger(extended,11,64)
  expect(triggerMessage(Uint8Array.of(153,53,90),next)).toBeNull()
  expect(triggerMessage(Uint8Array.of(153,64,90),next)).toEqual(Uint8Array.of(153,53,90))
  expect((await loadKit(kitFile({starter,kit:next}))).kit).toEqual(next)
  expect(unpack(pack({...fixture,notes,kit:next})).kit).toEqual(next)
})

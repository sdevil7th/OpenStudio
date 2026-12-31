import {readFileSync} from 'node:fs'
import {it,expect} from 'vitest'
import {VoiceBank} from './render'
import {emptyPattern,validatePattern,type Note} from './pattern'
import {expressive,neutral,trimGesture} from './mpe'
import {MidiTake} from './take'
import {pack,unpack} from './recipe'
import {writeMidi} from './midi'
import {factoryAcoustic,acousticPresets} from './acoustic'
import {factorySynth,synthPresets} from './synth'
import {starters} from './starters'

const note:Note={pitch:60,length:8,step:0,velocity:90}
const hit={...note,mpe:[{at:0,bend:0,pressure:64,slide:12},{at:3,bend:512,pressure:127,slide:115}]}
const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
it('records independent bend, channel pressure and timbre per member on the selected zone',()=>{
  for(const zone of ['lower','upper'] as const){
    const take=new MidiTake(emptyPattern())
    take.zone=zone
    take.receive(Uint8Array.of(145,60,80),10)
    take.receive(Uint8Array.of(146,62,90),11)
    take.receive(Uint8Array.of(209,80),44)
    take.receive(Uint8Array.of(178,74,100),44)
    take.receive(Uint8Array.of(226,0,80),45)
    take.receive(Uint8Array.of(129,60,0),600)
    const result=take.finish(850)
    expect(result.controls).toBeUndefined()
    expect(result.notes[0].mpe?.at(-1)).toEqual({at:1,...neutral,pressure:80})
    expect(result.notes[1].mpe?.at(-1)).toEqual({at:1,...neutral,bend:2048,slide:100})
    expect(unpack(pack(result))).toEqual(result)
  }
})
it('rejects malformed expressions, trims shortened notes and carries points into format 0 export',async()=>{
  const pattern={...emptyPattern(),notes:[hit]}
  expect(unpack(pack(pattern))).toEqual(pattern)
  expect(()=>unpack({...pack(pattern),gestures:'AA=='})).toThrow()
  expect(()=>validatePattern({...pattern,notes:[{...note,mpe:[{at:32,...neutral}]}]})).toThrow()
  expect(trimGesture({...note,length:1,mpe:[{at:4,...neutral}]})).toEqual({...note,length:1})
  const bytes=Buffer.from(await writeMidi(pattern).arrayBuffer())
  expect(bytes.includes(Buffer.from([209,127]))).toBe(true)
  expect(bytes.includes(Buffer.from([177,74,115]))).toBe(true)
})
it('allocates members independently, chases clipped points, reuses released members and refuses overflow',()=>{
  const first={start:5,end:10,key:60,note:hit,time:(n:number)=>n}
  const messages:number[][]=[]
  expressive('upper',[first,{...first,key:62},{...first,start:10,end:15}],(_,data)=>messages.push(data))
  expect(messages).toContainEqual([222,127])
  expect(messages).toContainEqual([189,74,115])
  expect(messages.filter(m=>m[0]===158)).toHaveLength(2)
  expect(()=>expressive('lower',Array(16).fill(first),()=>{})).toThrow(/15/)
})
it('preserves pedal-held member expression on both MIDI writers and reimport',async()=>{
  const {blank,addTake}=await import('../session')
  const {readMidi}=await import('./midi')
  const {sessionMidi}=await import('./sessionMidi')
  const pattern=validatePattern({...emptyPattern(),bars:1,tempo:120,notes:[
    {...hit,length:2},{...hit,pitch:64,length:2,step:2},{...hit,pitch:66,length:2,step:4},
  ],controls:[{lane:'damper',step:0,value:127},{lane:'damper',step:4,value:0}]})
  const doc=addTake(blank(),'source','Piano',0,96000)
  doc.tracks[0].clips[0].pattern=pattern
  for(const file of [writeMidi(pattern),sessionMidi(doc)]){
    const bytes=Buffer.from(await file.arrayBuffer())
    expect(bytes.includes(Buffer.from([145,60,90]))).toBe(true)
    expect(bytes.includes(Buffer.from([146,64,90]))).toBe(true)
    expect(bytes.includes(Buffer.from([145,66,90]))).toBe(true)
    expect(bytes.includes(Buffer.from([176,64,0,0,225]))).toBe(true)
    const reopened=await readMidi(file)
    const notes=reopened.parts.flatMap(p=>p.notes)
    const first=notes.find(n=>n.pitch===60)!
    expect(first.end).toBe(reopened.ppq/2)
    expect(first.heldUntil).toBe(reopened.ppq)
    expect(notes).toHaveLength(3)
    expect(notes.every(n=>n.mpe?.at(-1)?.pressure===127)).toBe(true)
  }
})
it('renders non-neutral member data and clears the voice before rendering an ordinary note',()=>{
  for(const starter of ['',...synthPresets,...acousticPresets]){
    const ordinary={...emptyPattern(),notes:[note],...(starter&&{
      starter,voice:starters[starter].voice,...(synthPresets.includes(starter)
        ?{synth:factorySynth(starter)}:{acoustic:factoryAcoustic(starter)})})}
    const before=bank.renderPattern(ordinary)
    const after=bank.renderPattern({...ordinary,notes:[hit]})
    expect(after.every(Number.isFinite)).toBe(true)
    expect(after.some((n,i)=>n!==before[i])).toBe(true)
    expect(Buffer.from(bank.renderPattern(ordinary).buffer).equals(Buffer.from(before.buffer))).toBe(true)
  }
})

it('chases a trimmed gesture at the session start on a dedicated lower-zone logical port',async()=>{
  const {blank,addTake}=await import('../session')
  const {sessionMidi}=await import('./sessionMidi')
  const doc=addTake(blank(),'source','Instrument',0,96000)
  const clip=doc.tracks[0].clips[0]
  clip.pattern={...emptyPattern(),notes:[hit]}
  clip.offset=6000
  clip.length=24000
  const bytes=Buffer.from(await sessionMidi(doc).arrayBuffer())
  expect(bytes.includes(Buffer.from([255,33,1,1]))).toBe(true)
  expect(bytes.includes(Buffer.from([209,127]))).toBe(true)
  expect(bytes.includes(Buffer.from([209,64]))).toBe(false)
  expect(bytes.includes(Buffer.from([145,60,90]))).toBe(true)
})

it('preserves 1,024 gesture points on 256 notes in an editable project ZIP and rejects overflow',async()=>{
  const {blank,addTake}=await import('../session')
  const {archiveAsync,unpack:openZip}=await import('../archive')
  const notes=Array.from({length:256},(_,i)=>({
    pitch:60+i%2,step:i>>1,length:1,velocity:90,
    mpe:Array.from({length:4},(_,at)=>({at,bend:at%2?8191:-8192,pressure:i&127,slide:127-at})),
  }))
  const pattern=validatePattern({...emptyPattern(),bars:8,notes})
  const samples=bank.renderPattern(pattern)
  expect(samples.every(Number.isFinite)).toBe(true)
  const doc=addTake(blank(),'source','Dense gestures',0,samples.length)
  doc.tracks[0].clips[0].pattern=pattern
  const zipped=await archiveAsync(doc,new Map([['source',[samples]]]))
  const restored=await openZip(zipped)
  expect(restored.doc.tracks[0].clips[0].pattern).toEqual(pattern)
  const longer={...notes[0],length:2,mpe:[...notes[0].mpe,{at:4,...neutral}]}
  const extended=[longer,...notes.slice(1)]
  extended[2]={...notes[2],pitch:65}
  expect(()=>validatePattern({...pattern,notes:extended})).toThrow(/1,024/)
  const recipe=pack(pattern)
  expect(()=>unpack({...recipe,gestures:btoa('x'.repeat(7169))})).toThrow()
})

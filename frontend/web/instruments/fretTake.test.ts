import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {performed} from './drumTiming'
import {StringPress} from './Fretboard'
import {emptyPattern,validatePattern} from './pattern'
import {VoiceBank} from './render'
import {factoryStudio,starters} from './starters'
import {FretTiming,fretPattern,savedTechnique,StringInput,type FretTechnique} from './stringInput'
import {MidiTake} from './take'

const wasm=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank=new VoiceBank(wasm)

function record(starter:string,technique:FretTechnique,tempo=120) {
  const pattern={...emptyPattern(),starter,voice:starters[starter].voice,tempo}
  const take=new MidiTake(pattern)
  take.quantize=false
  if(technique==='bend')take.zone='lower'
  const timing=new FretTiming(take)
  const stream:number[][]=[]
  let now=1234
  const input=new StringInput((...packet)=>{
    const data=new Uint8Array(packet)
    const at=technique==='bend'?now:timing.time(data,now)
    if(at===undefined)return false
    stream.push(packet)
    take.receive(data,at)
  },undefined,undefined,technique)
  return {
    press:(key:number,ch=2)=>new StringPress({play:input.play,release:input.release,bend:input.bend,velocity:87},ch,key),
    after:(ms:number)=>{now+=ms},
    finish:()=>validatePattern(fretPattern(take.finish(now),technique)),
    timing,stream,take,
  }
}

it('Bend preserves independent MPE trajectories and the existing tone',()=>{
  const r=record('Steel acoustic','bend')
  const first=r.press(59),second=r.press(64,1)
  r.after(125)
  first.drag(61,44)
  r.after(125)
  second.lift()
  first.lift()
  const result=r.finish()
  expect(result.studio).toBeUndefined()
  expect(savedTechnique(fretPattern(result,'slide'))).toBe('bend')
  expect(result.notes.map(n=>n.mpe?.at(-1)?.bend)).toEqual([683,0])
  expect(r.stream.filter(([status])=>status<160)).toEqual([[146,59,87],[145,64,87],[129,64,0],[130,59,0]])
})

it('uses custom settings on the correct side of the articulation threshold without editing the source',()=>{
  const starter='Steel acoustic'
  for(const glide of [0,1,25,26,400]){
    const studio={...factoryStudio(starter),glide,gain:-12,colour:.22}
    const pattern={...emptyPattern(),starter,voice:starters[starter].voice,studio}
    expect(fretPattern(pattern,'hammer').studio).toEqual({...studio,glide:glide>0&&glide<=25?glide:12})
    expect(fretPattern(pattern,'slide').studio).toEqual({...studio,glide:glide>25?glide:80})
    expect(fretPattern(pattern,'bend')).toBe(pattern)
    expect(studio.glide).toBe(glide)
  }
})

it('a blocked second touch and vertical drift cannot steal the sounding string',()=>{
  const r=record('Fingerstyle bass','slide')
  const finger=r.press(38)
  r.after(125)
  const ignored=r.press(43,1)
  ignored.lift()
  finger.drag(40,-44)
  r.after(125)
  finger.lift()
  expect(r.stream).toEqual([[144,38,87],[144,40,87],[128,38,0],[128,40,0]])
  expect(r.finish().studio?.glide).toBe(78)
})

it('a repeat inside an occupied grid cell is skipped without losing later notes',()=>{
  const r=record('Clean electric','hammer')
  const finger=r.press(59)
  r.after(47)
  finger.drag(62,0)
  r.after(53)
  finger.drag(59,0)
  expect(r.take.held).toEqual([62])
  r.after(139)
  finger.drag(61,0)
  r.after(100)
  finger.lift()
  expect(r.timing.skipped).toBe(1)
  expect(r.take.held).toEqual([])
  expect(performed(r.finish()).map(n=>n.pitch)).toEqual([59,62,61])
  expect(r.stream.map(([status,pitch])=>[status,pitch])).toEqual([[144,59],[144,62],[128,59],[144,61],[128,62],[128,61]])
})

it('lifting over a skipped replacement damps the prior sounding fret',()=>{
  const r=record('Steel acoustic','hammer')
  const finger=r.press(59)
  r.after(31)
  finger.drag(62,0)
  r.after(18)
  finger.drag(59,0)
  r.after(20)
  finger.lift()
  expect(r.stream.at(-1)).toEqual([128,62,0])
  expect(r.take.held).toEqual([])
  expect(r.finish().notes).toHaveLength(2)
})

it.each([33.3,100,120,199.7])('keeps overlap at grid boundaries and gaps between separate attacks at %s BPM',tempo=>{
  const r=record('Driven electric','slide',tempo)
  const step=15000/tempo
  const finger=r.press(59)
  r.after(step)
  finger.drag(61,0)
  r.after(step*.5)
  finger.lift()
  r.after(step*.5)
  r.press(59).lift()
  const [a,b,c]=performed(r.finish())
  expect((a.step+a.length-b.step)*120).toBeCloseTo(1,5)
  expect(b.step+b.length).toBeLessThan(c.step)
  expect(c.length*120).toBeCloseTo(1,5)
})

it('a rapid zigzag across fret wires cannot invalidate an otherwise playable take',()=>{
  for(const tempo of [20,119.9,120,176.8,230]){
    const r=record('Fingerstyle bass','hammer',tempo)
    const finger=r.press(38)
    for(let i=1;i<117;i++){
      r.after(((i*37)%20)/100*15000/tempo)
      finger.drag(38+(i*11)%7,0)
    }
    finger.lift()
    const notes=performed(r.finish())
    expect(notes.length).toBeGreaterThan(12)
    expect(r.take.held).toEqual([])
  }
})

it('keeps the first 128 notes when a fast run fills a one-bar pattern',()=>{
  const r=record('Clean electric','slide')
  const finger=r.press(59)
  for(let i=1;i<138;i++){
    r.after(12.5)
    finger.drag(59+i%12,0)
  }
  finger.lift()
  expect(r.finish().notes).toHaveLength(128)
  expect(r.timing.full).toBe(true)
  expect(r.take.held).toEqual([])
})

interface Kernel extends WebAssembly.Exports{
  _initialize():void
  memory:WebAssembly.Memory
  studioLiveStart(...input:number[]):number
  studioBlock(frames:number):number
  studioMidi(status:number,pitch:number,velocity:number,range:number):void
}
const fretted=Object.entries(starters).filter(([,s])=>s.studio?.family==='Clean Guitar').map(([name])=>name)
for(const technique of ['hammer','slide'] as const) {
  it.each(fretted)('matches live and saved '+technique+' on %s across two fret changes',starter=>{
    const r=record(starter,technique)
    const key=starters[starter].voice==='bass'?38:59
    const finger=r.press(key)
    r.after(125)
    finger.drag(key+3,-30)
    r.after(250)
    finger.drag(key,-5)
    r.after(125)
    finger.lift()
    const take=r.finish()
    expect(savedTechnique(take)).toBe(technique)
    const pcm=bank.renderPattern(take)
    const {colour,vibrato,glide,release,gain}=take.studio!
    const k=new WebAssembly.Instance(wasm).exports as Kernel
    k._initialize()
    expect(k.studioLiveStart(48000,starters[starter].studio!.model,colour,vibrato,glide,release,gain,0)).toBe(1)
    const send=(i:number)=>{const [status,n,v]=r.stream[i];k.studioMidi(status,n,v,2)}
    let delta=0
    for(let i=0;i<pcm.length;i+=120){
      if(i===0)send(0)
      if(i===6000){send(1);send(2)}
      if(i===18000){send(3);send(4)}
      if(i===24000)send(5)
      const audio=new Float32Array(k.memory.buffer,k.studioBlock(120),120)
      for(let j=0;j<120;j++)delta=Math.max(delta,Math.abs(pcm[i+j]-audio[j]))
    }
    expect(delta).toBeLessThan(1e-6)
    const picked=bank.renderPattern({...take,studio:{...take.studio!,glide:0}})
    expect(pcm.subarray(6000,18000).some((v,i)=>Math.abs(v-picked[i+6000])>.001)).toBe(true)
  })
}

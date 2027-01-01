import {readFileSync} from 'node:fs'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {VoiceBank} from './render'
import {factoryStudio} from './starters'
import {MidiTake} from './take'
import {emptyPattern} from './pattern'
import {PendingZonePedals} from './studioLive'

const wasm=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
interface Processor {
  port:{onmessage(event:{data:number}):void}
  process(inputs:Float32Array[][],outputs:Float32Array[][]):boolean
}
type Constructor=new(options:{processorOptions:object})=>Processor
let Worklet:Constructor

// Exercise real worklet messages, voice DSP and output at browser quantum
// size without acquiring any audio device or starting a browser.
beforeEach(async()=>{
  vi.resetModules()
  vi.stubGlobal('sampleRate',48000)
  vi.stubGlobal('AudioWorkletProcessor',class { port={postMessage(){},close(){}} })
  vi.stubGlobal('registerProcessor',(name:string,processor:Constructor)=>{
    expect(name).toBe('studio-live')
    Worklet=processor
  })
  await import('./studioLive.worklet')
})
afterEach(()=>{vi.unstubAllGlobals()})

function monitor(capture:boolean,grand=false,manager=-1,kit=false) {
  const processor=new Worklet({processorOptions:{
    ...factoryStudio(kit?'Acoustic kit':grand?'Concert grand':'Concert flute'),wasm,capture,manager,model:kit?14:grand?12:4,
  }})
  return {
    processor,
    send(status:number,a:number,b:number) {
      processor.port.onmessage({data:status|(a<<8)|(b<<16)})
    },
    block(count:number) {
      const samples=new Float32Array(128)
      for(let n=0;n<count;n++) expect(processor.process([],[[samples]])).toBe(true)
      return samples
    },
  }
}

for(const manager of [0,15]) {
  const owner=176|manager,zone=manager?'upper':'lower'
  it(zone+' matches saved grand audio across overlapping sostenuto, sustain and member resets',()=>{
    const take=new MidiTake({...emptyPattern(),starter:'Concert grand'})
    take.zone=zone
    const live=monitor(true,true,manager)
    const events=[
      [0,145,48,102],[1,177,66,127],[2,129,48,0],[2,145,55,88],
      [3,owner,66,127],[3,177,121,0],[4,129,55,0],
      [7,177,64,90],[8,owner,66,0],[9,owner,64,127],[10,177,121,0],[11,owner,64,0],
    ]
    const frames=new Float32Array(16*6000)
    let cursor=0
    for(let i=0;i<frames.length;i+=120){
      while(events[cursor]?.[0]===i/6000) {
        const [step,status,a,b]=events[cursor++]
        take.receive(Uint8Array.of(status,a,b),step*125)
        live.send(status,a,b)
      }
      expect(live.processor.process([],[[frames.subarray(i,i+120)]])).toBe(true)
    }
    const saved=take.finish(16*125)
    expect(saved.notes.map(n=>n.length)).toEqual([11,2])
    const rendered=new VoiceBank(wasm).renderPattern(saved)
    let delta=0
    for(let i=0;i<frames.length;i++) delta=Math.max(delta,Math.abs(rendered[i]-frames[i]))
    expect(delta).toBeLessThan(1e-6)
  })
  it(zone+' combines wheel, expression, soft and partial damper, then resets all sources',()=>{
    const merged=monitor(true,false,manager),reference=monitor(true,false,manager)
    merged.send(177,1,93)
    merged.send(owner,1,54)
    reference.send(owner,1,127)
    merged.send(177,11,64)
    merged.send(owner,11,100)
    reference.send(owner,11,50)
    merged.send(177,67,88)
    merged.send(owner,67,0)
    reference.send(owner,67,127)
    for(const m of [merged,reference]) m.send(145,62,104)
    expect(merged.block(80)).toEqual(reference.block(80))
    merged.send(177,121,0)
    reference.send(owner,1,54)
    reference.send(owner,11,100)
    reference.send(owner,67,0)
    expect(merged.block(80)).toEqual(reference.block(80))
    const a=monitor(true,true,manager),b=monitor(true,true,manager)
    a.send(177,64,52)
    a.send(owner,64,10)
    b.send(owner,64,52)
    for(const m of [a,b]) {
      m.send(145,50,98)
      m.block(14)
      m.send(129,50,0)
    }
    expect(a.block(72)).toEqual(b.block(72))
    a.send(177,64,127)
    a.send(177,66,127)
    for(const m of [a,b]) {
      m.send(owner,121,0)
      m.send(145,67,90)
      m.block(14)
      m.send(129,67,0)
    }
    expect(a.block(200).every(x=>!x)).toBe(true)
    expect(b.block(200).every(x=>!x)).toBe(true)
  })
  for (const managerFirst of [false,true]) it(zone+' transfers sustained startup ownership, manager first '+managerFirst,()=>{
    const pending=new PendingZonePedals(manager)
    const held=new Map<number,number>()
    const voice=monitor(true,true,manager)
    const first=managerFirst?manager:1,second=managerFirst?1:manager
    const packet=(key:number)=>145|(key<<8)
    pending.update(held,first,66,127)
    held.set(packet(55),packet(55)|(92<<16))
    for(let n=0;n<400;n++) pending.update(held,second,66,127)
    pending.update(held,first,66,0)
    if(!managerFirst) pending.update(held,1,121,0)
    expect(held.size).toBe(managerFirst?2:16)
    const post=(data:number)=>{ voice.processor.port.onmessage({data});return true }
    for(const data of held.values()) post(data)
    pending.handoff(post)
    expect(voice.block(20).some(x=>Math.abs(x)>.001)).toBe(true)
    voice.send(129,55,0)
    expect(voice.block(170).every(x=>!x)).toBe(true)
    voice.send(176|second,66,0)
    voice.send(145,60,102)
    voice.send(176|second,66,127)
    voice.block(16)
    voice.send(129,60,0)
    expect(voice.block(170).some(x=>Math.abs(x)>.001)).toBe(true)
    voice.send(176|second,66,0)
    expect(voice.block(170).every(x=>!x)).toBe(true)
  })
}

it('recording shares bend and expression across a split controller while audition stays channel-local',()=>{
  const split=monitor(true),single=monitor(true),audition=monitor(false)
  for(const m of [split,single,audition]) {
    m.send(145,60,105)
    m.block(32)
  }
  for(const [status,a,b] of [[224,127,127],[176,11,30],[176,121,0]]) {
    split.send(status,a,b)
    single.send(status+1,a,b)
    audition.send(status,a,b)
    const result=split.block(32)
    expect(result).toEqual(single.block(32))
    expect(result).not.toEqual(audition.block(32))
  }
})

it('uses the same captured pressure, colour, wheel, soft and damper controls across a split piano',()=>{
  const split=monitor(true,true),single=monitor(true,true)
  for (const [status,a,b] of [[176,67,127],[176,64,40],[144,60,94],[208,78,0],[176,1,80],
      [176,74,100],[128,60,0],[176,64,127],[176,121,0]]) {
    split.send(status===144||status===128?status+1:status,a,b)
    single.send(status+1,a,b)
    expect(split.block(14)).toEqual(single.block(14))
  }
  expect(split.block(300).every(x=>x===0)).toBe(true)
})

for(const cc of [120,123]) it('recording grand CC'+cc+' lifts only the damper on the other channel',()=>{
  const split=monitor(true,true),lift=monitor(true,true),audition=monitor(false,true)
  for(const m of [split,lift,audition]){
    m.send(145,48,88)
    m.send(177,66,127)
    m.send(177,64,100)
    m.send(145,60,95)
    m.send(145,64,86)
    m.send(161,64,88)
    m.send(209,76,0)
    m.block(32)
    m.send(129,48,0)
    m.send(129,60,0)
  }
  split.send(176,cc,0)
  lift.send(177,64,0)
  audition.send(176,cc,0)
  const after=split.block(100)
  expect(after).toEqual(lift.block(100))
  expect(after).not.toEqual(audition.block(100))
  for(const m of [split,lift]){
    m.send(129,64,0)
    expect(m.block(200).some(x=>x!==0)).toBe(true)
    m.send(177,66,0)
    expect(m.block(300).every(x=>x===0)).toBe(true)
  }
})

it('shared lane reset leaves a held pedal on another input channel intact',()=>{
  const voice=monitor(true)
  voice.send(145,60,98)
  voice.send(177,64,127)
  voice.block(32)
  voice.send(129,60,0)
  voice.send(176,11,0)
  expect(voice.block(48).every(x=>Math.abs(x)<.0001)).toBe(true)
  voice.send(176,121,0)
  expect(voice.block(90).some(x=>Math.abs(x)>.001)).toBe(true)
  voice.send(177,64,0)
  expect(voice.block(90).every(x=>!x)).toBe(true)
})

it('limits the fallback pad strike without shortening the saved envelope',()=>{
  const bank=new VoiceBank(wasm)
  const settings={...factoryStudio('Distant tide'),attack:8000}
  const strike=(short:boolean)=>bank.audition('pad',60,112,'Distant tide',undefined,undefined,undefined,settings,short)
  const hit=strike(true)
  expect(hit.length).toBe(38400)
  expect(hit.some(x=>Math.abs(x)>.001)).toBe(true)
  expect(hit.slice(-500).every(x=>!x)).toBe(true)
  expect(strike(false).length).toBe(48*(9400+settings.release))
  expect(settings.attack).toBe(8000)
})

it('keeps stereo worklet output consistent with a mono device after pedal and pressure changes',()=>{
  const processorOptions={...factoryStudio('Concert grand'),wasm,capture:true,manager:-1,model:12}
  const wide=new Worklet({processorOptions}),narrow=new Worklet({processorOptions})
  const left=new Float32Array(128),right=new Float32Array(128),mono=new Float32Array(128)
  let diff=0,side=0
  for (const [status,a,b] of [[145,41,86],[176,64,127],[129,41,0],[145,77,107],[208,92,0],[176,74,104],
      [176,1,60],[129,77,0],[176,64,40],[176,121,0]]) {
    for(const worklet of [wide,narrow]) worklet.port.onmessage({data:status|(a<<8)|(b<<16)})
    for(let block=0;block<32;block++) {
      expect(wide.process([],[[left,right]])).toBe(true)
      expect(narrow.process([],[[mono]])).toBe(true)
      for(let i=0;i<128;i++) {
        diff=Math.max(diff,Math.abs(mono[i]-(left[i]+right[i])/2))
        side=Math.max(side,Math.abs(left[i]-right[i]))
      }
    }
  }
  expect(side).toBeGreaterThan(.001)
  expect(diff).toBeLessThan(1e-6)
})

it('chokes a hardware open hat from a screen edge hit and ignores controls absent from the saved take',()=>{
  const split=monitor(true,false,-1,true),single=monitor(true,false,-1,true)
  split.send(185,11,0)
  split.send(185,67,127)
  split.send(185,74,0)
  split.send(153,46,105)
  single.send(144,46,105)
  expect(split.block(12)).toEqual(single.block(12))
  split.send(144,22,96)
  single.send(144,22,96)
  expect(split.block(12)).toEqual(single.block(12))
})

for(const recording of [true,false]) it('routes the Acoustic kit pedal across split MIDI channels with recording '+recording,()=>{
  const live=monitor(recording,false,-1,true),reference=monitor(recording,false,-1,true)
  for(const kit of [live,reference]){
    kit.send(153,46,106)
    expect(kit.block(18).some(x=>x!==0)).toBe(true)
    kit.send(176,4,127)
    expect(kit.block(9).every(x=>x===0)).toBe(true)
  }
  // Panic ends current hits but the foot remains down until controller reset.
  // The next tight strike has its own decay, not the 15 ms choke fade.
  for(const cc of [120,123,121]){
    live.send(cc===121?176:185,cc,0)
    if(cc!==121) reference.send(185,cc,0)
    reference.send(185,4,cc===121?0:127)
    for(const kit of [live,reference]) kit.send(153,26,104)
    const audio=live.block(150)
    expect(audio).toEqual(reference.block(150))
    const peak=Math.max(...audio.map(Math.abs))
    if(cc===121) expect(peak).toBeGreaterThan(.001)
    else expect(peak).toBeLessThan(.0001)
  }
})

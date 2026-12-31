import {readFileSync} from 'node:fs'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {VoiceBank} from './render'
import {factoryStudio} from './starters'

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

function monitor(capture:boolean,grand=false) {
  const processor=new Worklet({processorOptions:{
    ...factoryStudio(grand?'Concert grand':'Concert flute'),wasm,capture,manager:-1,model:grand?12:4,
  }})
  return {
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

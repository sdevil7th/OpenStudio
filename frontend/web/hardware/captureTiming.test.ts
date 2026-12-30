import {readFileSync} from 'node:fs'
import {afterEach,expect,it,vi} from 'vitest'
import type {Setup} from '../processor'
import {TakeConformer,validClockBlock,type ClockBlock} from './captureTiming'
import {ClockTracker} from './follow'
import {tempoMap} from '../metronome/tempoMap'
import {prepareClick} from '../metronome/sounds'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
interface Processor {
  port:{onmessage(e:{data:unknown}):void}
  process(input:Float32Array[][],output:Float32Array[][]):boolean
}
type Worklet=new(o:{processorOptions:Setup})=>Processor
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules()})

async function fixture(from:number,stop:number,delay:number,quad=false){
  const blocks:ClockBlock[]=[],ended:{frame:number;error?:string}[]=[]
  let recycle:Float32Array|undefined
  let Studio!:Worklet
  vi.stubGlobal('AudioWorkletProcessor',class {
    port={postMessage(message:{type:string;frame:number;count:number;buffer:Float32Array;rightOffset:number;timingOffset:number}) {
      if(message.type==='end') ended.push(message)
      if(message.type!=='pcm') return
      const {buffer,rightOffset,timingOffset,count}=message
      recycle=buffer
      blocks.push({audio:Array.from({length:quad?4:2},(_,i)=>buffer.slice(i*rightOffset,i*rightOffset+count)),
        timing:new Uint16Array(buffer.slice(timingOffset,timingOffset+Math.ceil(count/128)))})
    }}
  })
  vi.stubGlobal('registerProcessor',(_:string,ctor:Worklet)=>{Studio=ctor})
  await import('../processor')
  const unit=new Studio({processorOptions:{wasm,voices:[],pages:[],record:true,
    inputMode:'stereo',inputPatch:quad?{width:4,left:4,right:2,extra:[1,3]}:undefined,start:0,captureFrom:from,stop,follow:{channels:2,map:tempoMap(120),delay},
    click:prepareClick(120),monitor:{lowCut:false,compress:false,db:-6}}})
  const left=new Float32Array(128),right=new Float32Array(128)
  const output=[[new Float32Array(128),new Float32Array(128)]]
  function quantum(at:number,rate:number,bad=false){
    if(recycle){
      unit.port.onmessage({data:recycle})
      recycle=undefined
    }
    vi.stubGlobal('currentFrame',at)
    if(rate) unit.port.onmessage({data:{type:'pulse',period:1000/rate,tick:at*rate/1000,sample:at}})
    for(let i=0;i<128;i++){
      left[i]=bad?NaN:Math.sin((at+i)*440*2*Math.PI/48000)*.5
      right[i]=-left[i]
    }
    return unit.process([quad?[left,right,new Float32Array(128).fill(.25),new Float32Array(128).fill(.125)]:[left,right]],output)
  }
  return {blocks,ended,quantum,unit}
}

it.each([.5,1,1.5,2])('seals an exact compensated punch and preserves stereo pitch at %sx',async rate=>{
  const from=6000,stop=54000,delay=723
  const {blocks,ended,quantum}=await fixture(from,stop,delay)
  expect(quantum(-128,0)).toBe(true)
  expect(blocks).toHaveLength(0)
  for(let at=0;at<125000;at+=128) if(!quantum(at,rate)) break
  expect(ended).toMatchObject([{frame:stop,error:undefined}])
  const fit=new TakeConformer(2,'pitch',stop-from)
  blocks.forEach(b=>fit.push(b))
  const result=fit.finish()
  expect(result.frames).toBe(stop-from)
  const [left,right]=await Promise.all(result.planes.map(async b=>new Float32Array(await b.arrayBuffer())))
  let crossings=0,error=0
  for(let i=0;i<left.length;i++){
    if(left[i]>=0 && left[i-1]<0) crossings++
    error=Math.max(error,Math.abs(left[i]+right[i]))
  }
  expect(error).toBe(0)
  expect(Math.abs(crossings-440)).toBeLessThanOrEqual(4)
  if(rate===1){
    const first=Math.fround(Math.sin((from+delay)*440*2*Math.PI/48000)*.5)
    expect(left[0]).toBe(first)
  }
})
it('stops on bad input and retains a usable last timed prefix without click bleed',async()=>{
  const {blocks,ended,quantum}=await fixture(0,48000,0)
  for(let at=0;at<12800;at+=128) quantum(at,1)
  expect(quantum(12800,1,true)).toBe(false)
  expect(ended[0].error).toMatch(/Invalid microphone/)
  const fit=new TakeConformer(2,'tape',48000)
  blocks.forEach(b=>fit.push(b))
  const result=fit.finish()
  const audio=new Float32Array(await result.planes[0].arrayBuffer())
  expect(audio).toEqual(Float32Array.from({length:12800},(_,i)=>Math.sin(i*440*2*Math.PI/48000)*.5))
  blocks[0].timing[1]=65535
  expect(validClockBlock(blocks[0],2)).toBe(false)
  expect(()=>new TakeConformer(2,'pitch',48000).push(blocks[0])).toThrow(/timing/)
})

it('conforms a minute of changing tempo with batched pulses, delayed input and an interrupted journal',async()=>{
  const from=24009,stop=from+60*48000
  const {blocks,ended,quantum,unit}=await fixture(from,stop,24000)
  const tracker=new ClockTracker('transport')
  tracker.receive(250,0)
  let next=0,tick=0
  for(let at=0;at<90*48000;at+=128){
    if(at%1536===0) while(next<=at){
      const stamp=next+36*Math.sin(1.2*tick++)
      const reading=tracker.receive(248,stamp/48)
      if(reading && typeof reading==='object')
        unit.port.onmessage({data:{type:'pulse',tick:reading.tick,sample:stamp,period:reading.period}})
      next+=120000/(120+35*Math.sin(next/48000*.6))
    }
    if(!quantum(at,0)) break
  }
  expect(ended).toMatchObject([{frame:stop,error:undefined}])
  expect(blocks.length).toBeGreaterThan(300)
  const seal=new TakeConformer(2,'pitch',stop-from)
  const recovery=new TakeConformer(2,'pitch',stop-from)
  let prefix=0
  blocks.forEach((b,index)=>{
    seal.push(b)
    if(index<150){
      prefix+=b.timing.at(-1)!
      recovery.push(b)
    }
  })
  const full=seal.finish(),partial=recovery.finish()
  expect(full.frames).toBe(stop-from)
  expect(partial.frames).toBe(prefix)
  const [left,right]=await Promise.all(full.planes.map(async b=>new Float32Array(await b.arrayBuffer())))
  const saved=new Float32Array(await partial.planes[0].arrayBuffer())
  // The last recovered grain cannot see the next missing raw block.
  let error=0,crossings=0
  for(let i=0;i<left.length;i++){
    if(i<saved.length-8192) error=Math.max(error,Math.abs(left[i]-saved[i]))
    error=Math.max(error,Math.abs(left[i]+right[i]))
    if(left[i]>=0 && left[i-1]<0) crossings++
  }
  expect(error).toBe(0)
  expect(Math.abs(crossings/60-440)).toBeLessThan(2)
},15000)

it('losing clock after a partial block ends capture once and leaves the timed audio usable',async()=>{
  const {blocks,ended,quantum}=await fixture(0,48000*3,97)
  for(let at=0;at<48000*2;at+=128) if(!quantum(at,at<19000?1.25:0)) break
  expect(ended).toHaveLength(1)
  expect(ended[0].error).toMatch(/Lost external MIDI clock/)
  expect(blocks.at(-1)!.audio[0].length).toBeLessThan(8192)
  const fit=new TakeConformer(2,'pitch',48000*3)
  blocks.forEach(b=>fit.push(b))
  const result=fit.finish()
  expect(result.frames).toBeGreaterThan(30000)
  // The last delivered boundary is floor((device samples - delay) * rate).
  // Clock loss cannot supply the remaining delayed microphone samples.
  const deviceFrames=ended[0].frame/1.25
  expect(deviceFrames%128).toBe(0)
  expect(result.frames).toBe(Math.floor((deviceFrames-97)*1.25))
  expect(quantum(48000*2,1)).toBe(false)
  expect(ended).toHaveLength(1)
})

it('keeps four mapped inputs aligned through a delayed punch using one external clock',async()=>{
  const {blocks,ended,quantum}=await fixture(2300,22000,970,true)
  for(let at=0;at<48000;at+=128) if(!quantum(at,1.5)) break
  expect(ended).toMatchObject([{frame:22000,error:undefined}])
  const fit=new TakeConformer(4,'pitch',19700)
  for(const block of blocks) fit.push(block)
  const result=fit.finish()
  expect(result.frames).toBe(19700)
  const [pin4,pin2,pin1,pin3]=await Promise.all(result.planes.map(async p=>new Float32Array(await p.arrayBuffer())))
  // The final stretched grain has zero-padded lookahead at the punch end.
  // All mapped pins must use identical weights, including that boundary.
  expect(pin4.subarray(0,-2048).every(n=>n===.125)).toBe(true)
  expect(pin3.every((n,i)=>n===2*pin4[i])).toBe(true)
  expect(pin1.some(n=>n>.4)).toBe(true)
  expect(pin1.every((n,i)=>n===-pin2[i])).toBe(true)
})

it('keeps every pin on eight-channel timed blocks and rejects mismatched planes',async()=>{
  const block={audio:Array.from({length:8},(_,c)=>new Float32Array(260).fill(c/8)),
    timing:new Uint16Array([128,256,260])}
  for(const mode of ['tape','pitch'] as const) {
    const fit=new TakeConformer(8,mode,260)
    fit.push(block)
    const result=fit.finish()
    expect(result.planes.length).toBe(8)
    for(const [index,plane] of result.planes.entries())
      expect(new Float32Array(await plane.arrayBuffer())).toEqual(block.audio[index])
  }
  expect(validClockBlock(block,7)).toBe(false)
  block.audio[7]=new Float32Array(259)
  expect(validClockBlock(block,8)).toBe(false)
  expect(()=>new TakeConformer(9,'pitch',260)).toThrow(/channel count/)
})

it('streams five minutes of changing clock capture into complete valid journal spans without retaining raw audio',async()=>{
  const from=3600,stop=from+300*48000
  const {blocks,ended,quantum,unit}=await fixture(from,stop,736)
  const tracker=new ClockTracker('pulse')
  let duration=0,count=0,tail=8192,next=0
  for(let at=0;at<360*48000;at+=128){
    while(next<=at){
      const reading=tracker.receive(248,next/48)
      if(reading && typeof reading==='object')
        unit.port.onmessage({data:{type:'pulse',tick:reading.tick,sample:next,period:reading.period}})
      next+=120000/(120+24*Math.sin(next/48000*.3))
    }
    const live=quantum(at,0)
    for(const block of blocks){
      if(tail!==8192 || !validClockBlock(block,2)) throw Error('Invalid or short journal block')
      duration+=block.timing.at(-1)!
      tail=block.audio[0].length
      count++
    }
    blocks.length=0
    if(!live)break
  }
  expect(ended).toMatchObject([{frame:stop,error:undefined}])
  expect(count).toBeGreaterThan(1500)
  expect(duration).toBe(stop-from)
},30000)

import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {voiceLabel} from './live/tuning'
import { prepareClick } from './metronome/sounds'
import {tempoMap} from './metronome/tempoMap'
import type { Setup } from './processor'

const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))
const size = 8192
type Packet = { type: 'pcm'; block:number; through:number; buffer: Float32Array; count: number; rightOffset?: number } |
  { type: 'end'; blocks:number; frame: number; error?: string; inputLost:boolean } |
  { type: 'position'; frame: number; voicedPeriod?:number }

interface Worklet {
  port: { onmessage(event: { data: unknown }): void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}

// Run the actual worklet and mixer with a synchronous stand-in for MessagePort.
// Transfer the backing stores in both directions so the original arrays detach.
async function recording(stop: number, clickBpm?: number, monitor?: Setup['monitor'], inputMode?: Setup['inputMode'], inputPatch?: Setup['inputPatch'],
    timing:Pick<Setup,'lead'|'intro'|'captureFrom'|'follow'>={}) {
  const blocks: Float32Array[] = []
  const pitch:string[]=[]
  const rightBlocks: Float32Array[] = []
  const returned: Float32Array[] = []
  const ended: Extract<Packet,{type:'end'}>[] = []
  type Processor = new (options: { processorOptions: Setup }) => Worklet
  vi.resetModules()
  let Processor!: Processor
  vi.stubGlobal('AudioWorkletProcessor', class {
    port = {
      postMessage(packet: Packet, transfer: Transferable[] = []) {
        const received = structuredClone(packet, { transfer })
        if (received.type === 'pcm') {
          expect(received.block).toBe(blocks.length)
          expect(received.through).toBe(blocks.length*size+received.count)
          blocks.push(received.buffer.slice(0, received.count))
          if (received.rightOffset) rightBlocks.push(received.buffer.slice(received.rightOffset,received.rightOffset + received.count))
          returned.push(received.buffer)
        } else if(received.type==='position') {
          pitch.push(voiceLabel(received.voicedPeriod??0))
        } else if (received.type === 'end') {
          expect(received.blocks).toBe(blocks.length)
          ended.push(received)
        }
      },
    }
  })
  vi.stubGlobal('registerProcessor', (name: string, factory: Processor) => {
    expect(name).toBe('studio-mixer')
    Processor = factory
  })
  await import('./processor')
  const worklet = new Processor({ processorOptions: { wasm, voices: [], start: 0, stop, record: true, click: clickBpm ? prepareClick(clickBpm) : undefined, monitor, inputMode, inputPatch, ...timing } })
  return {
    blocks, ended, rightBlocks, pitch,
    listen(source:Float32Array) {
      const output=[new Float32Array(source.length),new Float32Array(source.length)]
      worklet.process([[source]],[output])
      return output[0]
    },
    interface(values:number[]) {
      return worklet.process([values.map(n=>new Float32Array(128).fill(n))],[[new Float32Array(128),new Float32Array(128)]])
    },
    stereo(count: number) {
      const left = new Float32Array(count).fill(.25)
      const right = new Float32Array(count).fill(-.5)
      worklet.process([[left,right]], [[new Float32Array(count),new Float32Array(count)]])
    },
    mute() { worklet.port.onmessage({ data: 'mute-input' }); monitor = undefined },
    input(count: number, sample: number) {
      const out = [new Float32Array(count), new Float32Array(count)]
      const active = worklet.process([[new Float32Array(count).fill(sample)]], [out])
      if (clickBpm || monitor) expect(out.every(plane => plane.some(v => v !== 0))).toBe(true)
      else expect(out.every(plane => plane.every(value => value === 0))).toBe(true)
      return active
    },
    release() {
      const buffer = returned.shift()!
      worklet.port.onmessage({ data: structuredClone(buffer, { transfer: [buffer.buffer] }) })
    },
    stop() { worklet.port.onmessage({ data: 'stop' }) },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('recording buffer ownership', () => {
  it('reports a voiced input before tuning on existing positions and retires it on silence or mute',async()=>{
    const live=await recording(2*size,undefined,{db:-12,compress:false,lowCut:false,
      tuning:{amount:1,root:0,scale:'chromatic'}})
    const samples=Float32Array.from({length:size},(_,i)=>.25*Math.sin(2*Math.PI*432*i/48000))
    const original=samples.slice()
    for(let i=0;i<size;i+=128)live.listen(samples.subarray(i,i+128))
    expect(live.pitch.length).toBe(5)
    expect(live.pitch.at(-1)).toBe('A4 -32¢')
    for(let i=0;i<32;i++)live.listen(new Float32Array(128))
    expect(live.pitch.at(-1)).toBe('—')
    live.mute()
    for(let i=0;i<32;i++)live.listen(samples.subarray(i*128,i*128+128))
    expect(live.pitch.at(-1)).toBe('—')
    expect(live.blocks[0]).toEqual(original)
    expect(live.blocks[1].slice(4096)).toEqual(original.slice(0,4096))
    for(const n of [0,NaN,Infinity,-2,49,641])expect(voiceLabel(n)).toBe('—')
  })

  it('monitors with effects, mutes immediately and saves only dry input', async () => {
    const capture = await recording(256, undefined, { lowCut: true, compress: true, db: -12 })
    capture.input(128, .75)
    capture.mute()
    capture.input(128, .75)
    expect(capture.blocks[0]).toEqual(new Float32Array(256).fill(.75))
  })

  it('seals only complete quanta before a malformed microphone block', async () => {
    const capture = await recording(512)
    expect(capture.input(128, .125)).toBe(true)
    expect(capture.input(128, Number.NaN)).toBe(false)
    expect(capture.blocks).toEqual([new Float32Array(128).fill(.125)])
    expect(capture.ended).toMatchObject([{ frame:128, inputLost:false, error:expect.stringMatching(/invalid microphone/i) }])
  })

  it('routes left, right or both and preserves partial stereo blocks', async () => {
    for (const mode of ['left','right','stereo'] as const) {
      const capture = await recording(size+5,undefined,undefined,mode)
      capture.stereo(size-7)
      capture.stereo(128)
      expect(capture.blocks.map(b=>b.length)).toEqual([size,5])
      expect(capture.blocks.every(b=>b.every(v=>v===(mode==='right' ? -.5 : .25)))).toBe(true)
      if (mode === 'stereo') {
        expect(capture.rightBlocks.map(b=>b.length)).toEqual([size,5])
        expect(capture.rightBlocks.every(b=>b.every(v=>v===-.5))).toBe(true)
      } else expect(capture.rightBlocks).toHaveLength(0)
    }
  })

  it('sends click to the monitor and preserves only microphone input in the journal', async () => {
    const capture = await recording(128, 133)
    capture.input(128, .375)
    expect(capture.blocks[0].every(v => v === .375)).toBe(true)
  })

  it('keeps a partially filled block intact when a previous buffer returns', async () => {
    const capture = await recording(size * 2)
    for (let offset = 0; offset < size * 2; offset += 128) {
      if (offset === size + 1024) capture.release()
      capture.input(128, offset < size ? 0.25 : 0.75)
    }
    expect(capture.blocks).toHaveLength(2)
    expect(capture.blocks[0].every(v => v === 0.25)).toBe(true)
    expect(capture.blocks[1].every(v => v === 0.75)).toBe(true)
    expect(capture.ended).toMatchObject([{ frame: size * 2 }])
  })

  it('flushes a partial block once after a return, including across an irregular quantum', async () => {
    const capture = await recording(size * 2)
    capture.input(size - 3, -0.25)
    capture.input(131, 0.5)
    capture.release()
    capture.stop()
    capture.stop()
    expect(capture.blocks.map(block => block.length)).toEqual([size, 128])
    expect(capture.blocks[1].every(v => v === 0.5)).toBe(true)
    expect(capture.ended).toMatchObject([{ frame: size + 128 }])
  })

  it('stops on pool exhaustion without overwriting committed samples', async () => {
    const capture = await recording(size * 49)
    for (let i = 0; i < 47; i++) capture.input(size, 0.25)
    expect(capture.input(size + 32, 0.5)).toBe(false)
    expect(capture.blocks).toHaveLength(48)
    expect(capture.ended).toMatchObject([{ frame: size * 48, inputLost:false, error: expect.stringMatching(/storage/i) }])
  })
})

it('tunes the monitor but records the exact original samples and mutes immediately',async()=>{
  const n=6*size
  const stream=await recording(n,undefined,{db:-18,lowCut:false,compress:false,tuning:{root:0,scale:'major',amount:1}})
  const dry=Float32Array.from({length:n},(_,i)=>.25*Math.sin(2*Math.PI*432*i/48000))
  const wet=new Float32Array(n)
  for(let at=0;at<n;at+=128){
    if(at===n-128) stream.mute()
    wet.set(stream.listen(dry.subarray(at,at+128)),at)
    if(stream.blocks.length && at%size===size-128) stream.release()
  }
  expect(stream.blocks).toHaveLength(6)
  stream.blocks.forEach((block,i)=>expect(block.every((x,j)=>x===dry[i*size+j])).toBe(true))
  expect(wet.subarray(n-128).every(x=>x===0)).toBe(true)
  const {detector}=await import('./live/tuning')
  expect(detector(48000)(wet.subarray(n-8192,n-4096))).toBeCloseTo(440,0)
})

it('routes the selected two pins in order and preserves earlier blocks on interface loss',async()=>{
  const recorder=await recording(512,undefined,undefined,'stereo',{width:4,left:4,right:2})
  expect(recorder.interface([NaN,-.25,.5,.125])).toBe(true)
  expect(recorder.interface([.25,-.5])).toBe(false)
  expect(recorder.ended[0]).toMatchObject({inputLost:true,error:expect.stringMatching(/lost a channel/)})
  expect(recorder.blocks).toEqual([new Float32Array(128).fill(.125)])
  expect(recorder.rightBlocks).toEqual([new Float32Array(128).fill(-.25)])
})
it('flags a disappearing mono source separately from a corrupt packet, flushing the intact prefix once',async()=>{
  const recorder=await recording(512)
  expect(recorder.interface([.2])).toBe(true)
  expect(recorder.interface([])).toBe(false)
  recorder.stop()
  expect(recorder.ended).toMatchObject([{inputLost:true,frame:128,error:expect.stringMatching(/interrupted/)}])
  expect(recorder.blocks).toEqual([new Float32Array(128).fill(.2)])
})
it.each(['count-in','punch lead','clock wait'])('retires an established input lost before the first saved sample during %s',async phase=>{
  vi.stubGlobal('currentFrame',0)
  const timing=phase==='count-in'?{lead:512,intro:{frames:512,plan:prepareClick(120)}}:
    phase==='clock wait'?{follow:{map:tempoMap(120),channels:2}}:{captureFrom:512}
  const recorder=await recording(1024,undefined,{db:-12,compress:false,lowCut:false},'stereo',{width:4,left:4,right:2},timing)
  // A missing initial quantum is allowed while the capture graph connects.
  expect(recorder.interface([])).toBe(true)
  expect(recorder.interface([0,.1,0,.2])).toBe(true)
  expect(recorder.interface([])).toBe(false)
  // Never pick up audio again on an unverified replacement graph.
  expect(recorder.interface([0,.3,0,.4])).toBe(false)
  recorder.stop()
  expect(recorder.ended).toMatchObject([{inputLost:true,frame:phase==='punch lead'?128:0,blocks:0,error:expect.stringMatching(/interrupted/)}])
  expect(recorder.blocks).toHaveLength(0)
  expect(recorder.rightBlocks).toHaveLength(0)
})

it('keeps startup bounded while the microphone is pending and starts only with connected input',async()=>{
  const pending=await recording(128)
  for(let i=0;i<800;i++)expect(pending.interface([])).toBe(true)
  expect(pending.interface([])).toBe(false)
  expect(pending.ended).toMatchObject([{frame:0,inputLost:true,blocks:0}])
  const ready=await recording(128)
  for(let i=0;i<10;i++)expect(ready.interface([])).toBe(true)
  expect(ready.interface([.25])).toBe(false)
  expect(ready.ended).toMatchObject([{frame:128,inputLost:false,blocks:1}])
  expect(ready.blocks).toEqual([new Float32Array(128).fill(.25)])
})

it('takes one dry channel from the eighth pin without passing the other seven',async()=>{
  const recorder=await recording(128,undefined,undefined,'right',{width:8,left:3,right:8})
  recorder.interface([.75,.125,.5,.5,0,0,-.25,-.5])
  expect(recorder.blocks).toEqual([new Float32Array(128).fill(-.5)])
  expect(recorder.rightBlocks).toEqual([])
})

it('enables and silences the click on a running playback clock',async()=>{
  vi.resetModules()
  let Processor!:new(options:{processorOptions:Setup})=>Worklet
  vi.stubGlobal('AudioWorkletProcessor',class {port={postMessage(){}}})
  vi.stubGlobal('registerProcessor',(_:string,factory:typeof Processor)=>{Processor=factory})
  await import('./processor')
  const clock=new Processor({processorOptions:{wasm,voices:[],start:0,stop:72000,record:false,click:prepareClick(120),clickEnabled:false}})
  const play=(frames:number)=>{
    const out=[new Float32Array(frames),new Float32Array(frames)]
    clock.process([],[out])
    return out[0].some(v=>v!==0)
  }
  expect(play(128)).toBe(false)
  clock.port.onmessage({data:{type:'playback-click',enabled:true}})
  expect(play(128)).toBe(true)
  clock.port.onmessage({data:{type:'playback-click',enabled:false}})
  expect(play(128)).toBe(false)
})

it('counts mapped bars before taking microphone samples, even at a partial quantum',async()=>{
  const {countIn}=await import('./metronome/countIn')
  const {addTake,blank}=await import('./session')
  const {archiveAsync,unpack}=await import('./archive')
  const doc={...addTake(blank(),'tone','Test',0,4000),key:{root:4,scale:'major' as const},countIn:2 as const,
    meterMarkers:[{frame:2400,id:'meter',numerator:3,denominator:8,accents:[true,false,false]}],
    tempoMarkers:[{frame:2400,id:'speed',tempo:125}]}
  const copy=await unpack(await archiveAsync(doc,new Map([['tone',[new Float32Array(4000)]]])))
  expect(copy.doc.key).toEqual(doc.key)
  const intro=countIn(copy.doc,2400)!
  expect(intro.frames).toBe(69120)
  expect(countIn(doc,0)?.frames).toBe(192000)
  vi.resetModules()
  let Processor!:new(options:{processorOptions:Setup})=>Worklet
  const captured:number[]=[]
  vi.stubGlobal('AudioWorkletProcessor',class {port={postMessage(data:Packet){
    if(data.type==='pcm')captured.push(...data.buffer.subarray(0,data.count))
  }}})
  vi.stubGlobal('registerProcessor',(_:string,factory:typeof Processor)=>{Processor=factory})
  vi.stubGlobal('currentFrame',0)
  await import('./processor')
  const engine=new Processor({processorOptions:{wasm,voices:[],start:0,stop:448,record:true,intro,lead:intro.frames}})
  let sound=0
  for(let i=0;i<Math.ceil(intro.frames/224);i++){
    const out=[new Float32Array(224),new Float32Array(224)]
    engine.process([[new Float32Array(224).fill(.25)]],[out])
    sound+=Number(out[0].some(v=>v!==0))
  }
  expect(sound).toBeGreaterThan(0)
  expect(captured).toHaveLength(0)
  for(let i=0;i<2;i++)engine.process([[new Float32Array(224).fill(.5)]],[[new Float32Array(224),new Float32Array(224)]])
  expect(captured).toHaveLength(448)
  expect(captured.every(v=>v===.5)).toBe(true)
})

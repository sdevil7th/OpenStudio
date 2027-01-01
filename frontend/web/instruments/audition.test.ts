import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Player, previewBus } from './player'
import { emptyPattern, patternFrames, type Pattern } from './pattern'
import { factorySynth } from './synth'

afterEach(()=>vi.unstubAllGlobals())

it('reserves headroom for a chord, retires the oldest key and drops late audition calls after dismissal',async()=>{
  const pattern:Pattern={...emptyPattern(),starter:'Clear lead',voice:'lead',
    synth:{...factorySynth('Clear lead'),outputGain:0,filterMode:1,filterQ:10}}
  const starts:Float32Array[]=[]
  const active=new Set<Source>()
  class Source {
    buffer!:Float32Array
    connect() {}
    start() {
      starts.push(this.buffer)
      active.add(this)
    }
    stop() { active.delete(this) }
  }
  const closed=vi.fn(async()=>{})
  class Context extends EventTarget {
    state='running'
    destination={}
    createGain(){return {context:this,gain:{value:0},connect(){},disconnect(){}}}
    createWaveShaper(){return {connect(){}}}
    createBuffer(_:number,size:number) {
      const samples=new Float32Array(size)
      return {getChannelData:()=>samples}
    }
    createBufferSource() {
      const source=new Source()
      return {
        set buffer(value:{getChannelData():Float32Array}) { source.buffer=value.getChannelData() },
        connect:()=>source.connect(),start:()=>source.start(),stop:()=>source.stop(),
      }
    }
    close=closed
  }
  vi.stubGlobal('AudioContext',Context)
  vi.stubGlobal('cancelAnimationFrame',vi.fn())
  vi.stubGlobal('fetch',async()=>new Response(readFileSync(new URL('./voices.wasm',import.meta.url))))
  const player=new Player()
  for (const key of [36,48,52,55,60]) await player.trySound(pattern,key,127)
  expect(starts).toHaveLength(5)
  expect(active.size).toBe(4)
  expect([...active].map(source=>source.buffer===starts[0])).toEqual([false,false,false,false])
  for (const pcm of starts) {
    expect(pcm.some(Boolean)).toBe(true)
    expect(pcm.every(x=>Number.isFinite(x) && Math.abs(x)<=.940001)).toBe(true)
  }
  const ctx=await player.monitorOutput()
  const bus=player.previewInput(ctx)
  expect(player.previewInput(ctx)).toBe(bus)
  const pending=player.trySound(pattern,64,96)
  player.dispose()
  await pending
  expect(()=>player.previewInput(ctx)).toThrow('Check your playback output')
  expect(active.size).toBe(0)
  expect(starts).toHaveLength(5)
  expect(closed).toHaveBeenCalledOnce()
})

it('rejects partial, sparse, aliased or stale-size instrument renders before they reach the session',async()=>{
  vi.stubGlobal('cancelAnimationFrame',vi.fn())
  let respond:(payload:unknown)=>void
  const terminate=vi.fn()
  class RenderWorker {
    onmessage!:(event:{data:unknown})=>void
    postMessage(){respond=data=>this.onmessage({data})}
    terminate=terminate
  }
  vi.stubGlobal('Worker',RenderWorker)
  const player=new Player()
  const take:Pattern={...emptyPattern(),voice:'keys',starter:'Concert grand',notes:[{step:0,pitch:60,length:4,velocity:88}]}
  const left=new Float32Array(patternFrames(take)),right=left.slice()
  for(const bad of [[left],[left,left],[left,,],new Array(2),[left,right.subarray(1)],[left.subarray(1),right.subarray(1)]]){
    const error=expect(player.renderChannels(take)).rejects.toThrow('Incomplete instrument audio')
    respond!(bad)
    await error
  }
  const ok=player.renderChannels(take)
  respond!([left,right])
  const actual=await ok
  expect(actual[0]).toBe(left)
  expect(actual[1]).toBe(right)
  expect(terminate).toHaveBeenCalledTimes(7)
})

it('rejects an incomplete stereo preview without converting samples to text',async()=>{
  class Context extends EventTarget { state='running' }
  const coercion=vi.fn()
  class PreviewWorker {
    onmessage!:(event:{data:unknown})=>void
    postMessage() {
      const samples=new Float32Array(100)
      samples.toString=coercion
      queueMicrotask(()=>this.onmessage({data:[samples]}))
    }
    terminate(){}
  }
  vi.stubGlobal('AudioContext',Context)
  vi.stubGlobal('Worker',PreviewWorker)
  const player=new Player()
  await expect(player.trySound({...emptyPattern(),starter:'Concert grand'},60,97))
    .rejects.toThrow('Incomplete instrument preview')
  expect(coercion).not.toHaveBeenCalled()
})

it('passes solo attacks at unity and bends loud sums smoothly below full scale',()=>{
  const shape={curve:new Float32Array(),connect:vi.fn()}
  const gain={gain:{value:0},connect:vi.fn()}
  const destination={}
  previewBus({createGain:()=>gain,createWaveShaper:()=>shape,destination} as unknown as BaseAudioContext)
  expect(gain.connect).toHaveBeenCalledWith(shape)
  expect(shape.connect).toHaveBeenCalledWith(destination)
  const table=shape.curve
  const transfer=(value:number)=>table[Math.round((1+value*gain.gain.value)*(table.length-1)/2)]
  for(const level of [-.75,-.25,0,.125,.5,.75])expect(transfer(level)).toBe(level)
  expect(table.every((x,i)=>Number.isFinite(x) && Math.abs(x)<=.960001 && (!i || x>=table[i-1]))).toBe(true)
  expect(transfer(1)).toBeGreaterThan(.9)
  expect(transfer(1)).toBeLessThan(transfer(2))
  expect(transfer(-8)).toBe(-transfer(8))
})

it('keeps rapid classic step feedback off the long preview queue and retires stale worker replies',async()=>{
  const played:number[]=[]
  class Context extends EventTarget {
    state='running'
    destination={}
    createGain(){return {context:this,gain:{value:0},connect(){},disconnect(){}}}
    createWaveShaper(){return {connect(){}}}
    createBuffer(_:number,size:number){
      const samples=new Float32Array(size)
      return {length:size,getChannelData:()=>samples}
    }
    createBufferSource(){
      return {buffer:{length:0},connect(){},start(){played.push(this.buffer.length)},stop(){}}
    }
    close(){}
  }
  const workers:Delayed[]=[]
  class Delayed {
    onmessage!:(event:{data:unknown})=>void
    postMessage=vi.fn()
    terminate=vi.fn()
    constructor(){workers.push(this)}
    reply(size=96000){this.onmessage({data:[new Float32Array(size)]})}
  }
  vi.stubGlobal('AudioContext',Context)
  vi.stubGlobal('Worker',Delayed)
  vi.stubGlobal('cancelAnimationFrame',vi.fn())
  vi.stubGlobal('fetch',async()=>new Response(readFileSync(new URL('./voices.wasm',import.meta.url))))
  const player=new Player()
  await Promise.all([53,57,60,64,67].map(note=>player.audition('pad',note,96,'Soft pad')))
  expect(workers).toHaveLength(0)
  expect(played).toEqual(Array(5).fill(24000))
  const browse=()=>player.audition('pad',60,96,'Soft pad',undefined,undefined,undefined,undefined,'browse')
  const pending=Array.from({length:4},browse)
  await vi.waitFor(()=>expect(workers[0].postMessage).toHaveBeenCalledTimes(4))
  await expect(browse()).rejects.toThrow('Four previews')
  player.stop()
  await Promise.all(pending)
  expect(workers[0].terminate).toHaveBeenCalledOnce()
  const next=player.trySound({...emptyPattern(),voice:'pad',starter:'Soft pad'},60,96)
  await vi.waitFor(()=>expect(workers).toHaveLength(2))
  workers[0].reply(1)
  workers[1].reply()
  await next
  expect(played).toEqual([...Array(5).fill(24000),96000])
  player.dispose()
})

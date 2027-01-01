import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Player } from './player'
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
    expect(pcm.every(x=>Number.isFinite(x) && Math.abs(x)<=.235001)).toBe(true)
  }
  const pending=player.trySound(pattern,64,96)
  player.dispose()
  await pending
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

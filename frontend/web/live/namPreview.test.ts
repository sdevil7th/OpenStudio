import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { offlinePassage } from './namPreview'
import { LiveNam, QUANTUM } from './nam'

const input=Float32Array.from({length:3*QUANTUM-9},(_,i)=>Math.sin(i*.2)*.5)
it('keeps offline preview aligned with a primed live A1 and short cabinet through a partial block',()=>{
  const module=new WebAssembly.Module(readFileSync(new URL('../process/nam-a1.wasm',import.meta.url)))
  const weights=Float32Array.from({length:13802},(_,i)=>Math.sin(i*9)*.09)
  const cabinet=Float32Array.of(.5,.25,.125)
  const reference=new LiveNam({module,weights,cabinet})
  expect(reference.reactorBytes).toBeGreaterThan(0)
  const preview=offlinePassage(module,{profile:'A1',weights},cabinet,input.slice())
  for(let i=0;i<input.length;i+=QUANTUM) {
    const dry=new Float32Array(QUANTUM),wet=new Float32Array(QUANTUM)
    dry.set(input.subarray(i,i+QUANTUM))
    expect(reference.process(dry,wet,QUANTUM)).toBe(true)
    expect(preview.slice(i,i+QUANTUM)).toEqual(wet.slice(0,Math.min(QUANTUM,input.length-i)))
  }
})

it('allows a mono LSTM preview while rejecting unsafe levels and long passages',()=>{
  const module=new WebAssembly.Module(readFileSync(new URL('../process/nam-lstm3.wasm',import.meta.url)))
  const weights=new Float32Array(70)
  weights[24]=weights[66]=1
  const capture={profile:'LSTM3' as const,weights}
  const preview=offlinePassage(module,capture,Float32Array.of(.5),input.slice())
  let cell=0
  for(let i=0;i<input.length;i++){
    cell=.5*cell+.5*Math.tanh(input[i])
    expect(preview[i]).toBeCloseTo(.25*Math.tanh(cell),6)
  }
  expect(()=>offlinePassage(module,capture,undefined,new Float32Array(4*48000+1))).toThrow('Invalid preview')
  weights[69]=32
  expect(()=>offlinePassage(module,capture,undefined,input.slice())).toThrow('Unsafe')
})

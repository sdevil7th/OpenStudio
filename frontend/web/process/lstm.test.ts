import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { amplify, prepare, readCapture, readOfflineCapture, type AmpPeak } from './nam'

const config={input_size:1,hidden_size:3,num_layers:1}
const weights=Array(70).fill(0)
weights[24]=1 // First candidate cell receives the mono input.
weights[66]=1 // First hidden state feeds the output.
function model(changes:object={}) {
  return new TextEncoder().encode(JSON.stringify({architecture:'LSTM',version:'0.5.4',sample_rate:48000,
    config,weights,...changes})).buffer
}

it('admits the exact mono LSTM architecture offline and keeps the live parser A1-only', ()=>{
  const data=readOfflineCapture('test.NAM',model())
  expect(data.profile).toBe('LSTM3')
  expect(data.weights).toEqual(Float32Array.from(weights))
  expect(()=>readCapture('test.NAM',model())).toThrow('A1')
  for(const bad of [
    {config:{...config,hidden_size:4}}, {config:{...config,input_size:2}}, {config:{...config,num_layers:2}},
    {config:{...config,condition_dsp:{}}}, {config:{...config,head:null}}, {config:{...config,hidden_size:'3'}},
    {architecture:'SlimmableContainer'}, {version:'0.5.0'}, {version:'0.6.0'}, {architecture:'WaveNet'},
    {sample_rate:44100}, {sample_rate:undefined}, {sample_rate:'48000'}, {path:'/unexpected'},
    {weights:[...weights,1]}, {weights:weights.slice(1)}, {weights:[null,...weights.slice(1)]},
    {weights:[65,...weights.slice(1)]}, {weights:['1',...weights.slice(1)]},
  ]) expect(()=>readOfflineCapture('test.nam',model(bad))).toThrow()
  expect(()=>readOfflineCapture('test.txt',model())).toThrow()
  expect(()=>readOfflineCapture('test.nam',new ArrayBuffer(1048577))).toThrow()
})

it('uses independent states, holds memory across partial blocks and matches a one-cell recurrence', async ()=>{
  const module=await WebAssembly.compile(readFileSync(new URL('./nam-lstm3.wasm',import.meta.url)))
  const capture=readOfflineCapture('mono.nam',model())
  const input=Float32Array.from({length:259},(_,i)=>Math.sin(i*0.2)*0.5)
  const audio=[input.slice(),new Float32Array(input.length)]
  amplify(module,audio,capture.weights,0,0,()=>{},capture.profile)
  let cell=0, error=0
  for(let i=0;i<input.length;i++) {
    cell=0.5*cell+0.5*Math.tanh(input[i])
    error=Math.max(error,Math.abs(audio[0][i]-0.5*Math.tanh(cell)))
  }
  expect(error).toBeLessThan(1e-6)
  expect(audio[1].every(x=>x===0)).toBe(true)
  expect(()=>prepare(module,capture.weights)).toThrow('weights')
  expect(()=>amplify(module,audio,capture.weights,0,0,()=>{})).toThrow('weights')
  for(const bad of [NaN,Infinity,65]) {
    const copy=capture.weights.slice()
    copy[0]=bad
    expect(()=>amplify(module,audio,copy,0,0,()=>{},'LSTM3')).toThrow()
  }
})

it('reports actual driven and trimmed stereo peaks from the last partial block without changing samples',async()=>{
  const module=await WebAssembly.compile(readFileSync(new URL('./nam-lstm3.wasm',import.meta.url)))
  const capture=readOfflineCapture('test.nam',model())
  const audio=[new Float32Array(257),new Float32Array(257)]
  audio[0][256]=.7
  audio[1][256]=-.1
  const reference=audio.map(channel=>channel.slice())
  const expected=audio.map(plane=>Math.abs(Math.fround(plane[256]*10**(6/20))))
  const levels:AmpPeak[]=[]
  amplify(module,reference,capture.weights,6,-12,()=>{},capture.profile)
  amplify(module,audio,capture.weights,6,-12,()=>{},capture.profile,channel=>levels.push(channel))
  expect(audio).toEqual(reference)
  expect(levels).toEqual(reference.map((channel,i)=>({input:expected[i],output:Math.abs(channel[256])})))
  expect(levels[0].input).toBeGreaterThan(1)
  expect(levels[1].output).toBeGreaterThan(0)
  expect(()=>amplify(module,audio,capture.weights,Infinity,0,()=>{},capture.profile,()=>{})).toThrow(/level/)
})

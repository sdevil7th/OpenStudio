import { expect, it } from 'vitest'
import { addTake, blank, edit, readFrames, validate, type DiskSound } from '../session'
import { addSelection, roomForSelection } from '../stems'
import { pairing, issue } from '../pair'
import { separate, margin } from './separate'

function level(plane:Float32Array, from:number, to:number) {
  let energy = 0
  for (let i=from;i<to;++i) energy += plane[i]*plane[i]
  return Math.sqrt(energy/(to-from))
}

it('separates a synthetic tone and impulse, reconstructs the input and preserves stereo polarity',()=>{
  const left = Float32Array.from({length:33001},(_,i)=>.2*Math.sin(i*Math.PI/32))
  left[16000] += .6
  const source = [left,left.map(x=>-x)]
  const {harmonic,percussive} = separate(source,0,left.length)
  for (let ch=0;ch<2;++ch) {
    expect(harmonic[ch].every((x,i)=> Math.abs(x+percussive[ch][i]-source[ch][i])<1e-6)).toBe(true)
    expect(level(harmonic[ch],5000,10000)).toBeGreaterThan(level(percussive[ch],5000,10000)*8)
    expect(Math.abs(percussive[ch][16000])).toBeGreaterThan(.4)
  }
  expect(harmonic[0].every((x,i)=> Math.abs(x+harmonic[1][i])<1e-7)).toBe(true)
  expect(percussive[0].every((x,i)=> Math.abs(x+percussive[1][i])<1e-7)).toBe(true)
})

it('retains exact window timing across paged analysis with a partial final block',()=>{
  const wave=Float32Array.from({length:22023},(_,i)=>i%1000 ? .2*Math.cos(i/31) : .7)
  const whole=separate([wave],0,wave.length)
  const at=8192
  const head=separate([wave.slice(0,at+margin)],0,at)
  const tail=separate([wave.slice(at-margin)],margin,wave.length-at)
  for(const key of ['harmonic','percussive'] as const) {
    expect(head[key][0].every((v,i)=>v===whole[key][0][i])).toBe(true)
    expect(tail[key][0].every((v,i)=>v===whole[key][0][i+at])).toBe(true)
  }
  expect(()=>separate([Float32Array.of(NaN)],0,1)).toThrow(/Invalid/)
})

it('inserts exactly one part within its own byte budget and preserves unselected material',async()=>{
  const first=addTake(blank(),'dry','Take',311,1000)
  const doc=edit(first,first.tracks[0].clips[0].id,'split',711)
  const source=doc.tracks[0].clips[1]
  const state={doc,media:new Map([['dry',[new Float32Array(1000)]]])}
  const names=['harmonic','percussive']
  const parts=names.map((name,i)=>({name,audio:{kind:'pcm-f32',planes:[new Blob([new Float32Array(600).fill(i)])],frames:600} as DiskSound}))
  const result={model:'Local',source,parts}
  expect(roomForSelection(state,result,names,true,6400).reason).toMatch(/space/)
  expect(roomForSelection(state,result,[],true).reason).toMatch(/Choose/)
  const keep=await addSelection(state,result,['percussive'],false,{budget:6400})
  expect(keep.doc.tracks).toHaveLength(2)
  expect(keep.doc.tracks[0]).toEqual(doc.tracks[0])
  const clip=keep.doc.tracks[1].clips[0]
  expect(clip.start).toBe(711)
  expect((await readFrames(keep.media.get(clip.asset)!,0,1))[0][0]).toBe(1)
  const mute=await addSelection(state,result,['harmonic'],true)
  validate(mute.doc,mute.media)
  expect(mute.doc.tracks).toHaveLength(3)
  expect(mute.doc.tracks[0].clips).toEqual([doc.tracks[0].clips[0]])
  expect(mute.doc.tracks[1].muted).toBe(true)
  await expect(addSelection(state,result,names,false,{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'})
  expect(doc.tracks[0].clips).toHaveLength(2)
})

it('honors cancellation while preparing and authenticating paired result files', async()=>{
  const pair=await pairing(issue('bs-roformer-sw'))
  const bytes=new Blob([new Uint8Array(1024)])
  const token=AbortSignal.abort()
  await expect(pair.pack('request',bytes,token)).rejects.toMatchObject({name:'AbortError'})
  const file=await pair.pack('result',bytes)
  await expect(pair.unpack('result',file,token)).rejects.toMatchObject({name:'AbortError'})
})

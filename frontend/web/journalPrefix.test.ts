import { describe, expect, it, vi } from 'vitest'
import { unpack } from './archive'
import { TakeConformer, type ClockBlock } from './hardware/captureTiming'
import { checkedBlock, readPrefix } from './journalPrefix'
import { readFrames } from './session'
import { recordingArchive } from './startupRecovery'

const plane=(value:number,n=16)=>new Float32Array(n).fill(value)
const timing=()=>Uint16Array.from({length:64},(_,i)=>96*(i+1))
const signal=()=>new AbortController().signal
function fixture(samples:unknown[],draft?:unknown,keys:IDBValidKey[]=samples.map((_,i)=>i)) {
  return readPrefix(samples.length,draft,async start=>({
    keys:keys.slice(start,start+32),samples:samples.slice(start,start+32),
  }),signal(),()=>{})
}

describe('separate recording ZIP',()=>{
  it('keeps the contiguous, aligned prefix only and labels every orphan plane independently',async()=>{
    const good={left:plane(.25),right:plane(-.4),extra:[plane(0),plane(.9)]}
    const invalid={...good,extra:[plane(.5),plane(NaN)]}
    const read=()=>fixture([good,good,invalid,good])
    const rescued=await recordingArchive(read,signal(),()=>{})
    expect(rescued).toMatchObject({blocks:2,total:4,frames:32,channels:4,stop:'invalid'})
    const {doc,media}=await unpack(rescued.file)
    expect(doc.tracks).toHaveLength(4)
    for(const [i,t] of doc.tracks.entries()) {
      const clip=t.clips[0]
      expect(t).toMatchObject({name:'Channel '+(i+1),muted:i>0})
      expect(clip).toMatchObject({start:0,length:32,offset:0})
      expect(media.get(clip.asset)).toEqual([plane([.25,-.4,0,.9][i],32)])
    }
  })

  it('rejects missing first blocks, impossible layouts and orphan clock timing',async()=>{
    const sample=plane(.1)
    const timed={audio:[sample],timing:new Uint16Array([16])}
    await expect(fixture([sample],undefined,[1])).rejects.toThrow(/prefix/)
    await expect(fixture([sample],{channels:2})).rejects.toThrow(/prefix/)
    await expect(fixture([sample],{channels:0})).rejects.toThrow(/format/)
    await expect(fixture([sample],{speed:'fast'})).rejects.toThrow(/format/)
    await expect(fixture([sample],{channels:1,speed:'pitch'})).rejects.toThrow(/prefix/)
    await expect(fixture([timed])).rejects.toThrow(/prefix/)
    await expect(fixture([timed],{speed:'pitch'})).rejects.toThrow(/layout/)
    await expect(fixture([{left:sample,right:sample,extra:[,,,,]}])).rejects.toThrow(/prefix/)
  })

  it('stops at the first gap, bad key, inconsistent channel or non-finite value, even across pages',async()=>{
    for(const bad of [31.5,'32',34]) {
      const samples=Array.from({length:34},()=>plane(.1))
      const keys=samples.map((_,i)=>i===32?bad:i)
      const prefix=await fixture(samples,undefined,keys)
      expect(prefix).toMatchObject({blocks:32,total:34,stop:'gap',sound:{frames:512}})
    }
    for(const bad of [null,plane(Infinity),plane(.25,8193),{left:plane(.1),right:plane(.1)}]) {
      const prefix=await fixture([plane(.2),bad,plane(.9)])
      expect(prefix).toMatchObject({blocks:1,stop:'invalid',sound:{frames:16}})
      expect(await readFrames(prefix.sound,0,16)).toEqual([plane(.2)])
    }
  })

  it.each(['pitch','tape'] as const)('uses saved %s timing without feeding any malformed lookahead',async speed=>{
    const block:ClockBlock={audio:[plane(.3,8192),plane(-.7,8192)],timing:timing()}
    const reference=new TakeConformer(2,speed,20000)
    reference.push(block)
    const valid=reference.finish()
    for(const invalid of [
      {...block,timing:new Uint16Array(64).fill(96)},
      {...block,audio:[plane(.3,8192),plane(NaN,8192)]},
      {...block,audio:Array(2)},
    ]) {
      const prefix=await fixture([block,invalid,block],{channels:2,speed})
      expect(prefix).toMatchObject({blocks:1,total:3,stop:'invalid',speed,sound:{frames:6144}})
      for(const [i,p] of prefix.sound.planes.entries())
        expect(Buffer.from(await p.arrayBuffer()).equals(Buffer.from(await valid.planes[i].arrayBuffer()))).toBe(true)
    }
  })

  it('aborts between requests, rejects changed rows and never swallows storage errors',async()=>{
    const task=new AbortController()
    const read=vi.fn(async()=>{task.abort();return {keys:[0],samples:[plane(1)]}})
    await expect(readPrefix(1,undefined,read,task.signal,vi.fn())).rejects.toMatchObject({name:'AbortError'})
    expect(read).toHaveBeenCalledTimes(1)
    await expect(readPrefix(1,undefined,async()=>({keys:[],samples:[]}),signal(),vi.fn())).rejects.toThrow(/changed/)
    await expect(readPrefix(1,undefined,async()=>{throw Error('Reader failed')},signal(),vi.fn())).rejects.toThrow(/Reader failed/)
    const orphan=vi.fn()
    await expect(recordingArchive(orphan,task.signal,vi.fn())).rejects.toMatchObject({name:'AbortError'})
    expect(orphan).not.toHaveBeenCalled()
  })
})

describe('per-block recording checks',()=>{
  const draft={asset:'take',checked:1,channels:8}
  const pins=Array.from({length:8},(_,i)=>plane(i/8))
  const [left,right,...extra]=pins
  const pcm={left,right,extra}
  it('keeps all eight channels aligned across a page, then stops before any same-sized replacement',async()=>{
    const blocks=Array.from({length:34},(_,i)=>checkedBlock('take',i,pcm))
    const good=await fixture(blocks,draft)
    expect(good.blocks).toBe(34)
    expect(await readFrames(good.sound,511,2)).toEqual(pins.map(p=>p.slice(0,2)))
    const at=blocks[32]
    for(const bad of [
      {...at,samples:{...pcm,left:right,right:left}},
      {...at,samples:{...pcm,extra:extra.slice().reverse()}},
      {...at,samples:{...pcm,left:plane(.0001)}},
      {...at,asset:'foreign'},blocks[31],{...at,crc:undefined},pcm,
    ]) {
      const data=[...blocks.slice(0,32),bad,blocks[33]]
      const prefix=await fixture(data,draft)
      expect(prefix).toMatchObject({blocks:32,total:34,stop:'invalid',sound:{frames:512}})
      expect(await readFrames(prefix.sound,510,2)).toEqual(pins.map(p=>p.slice(0,2)))
    }
  })

  it('binds mono exact views and salvages a consistent orphan without accepting a downgrade',async()=>{
    const buffer=plane(.3,19)
    const sample=buffer.subarray(1,17)
    const mono=checkedBlock('take',0,sample)
    buffer[0]=.9
    buffer[17]=1
    const recovered=await fixture([mono,checkedBlock('take',1,sample),checkedBlock('other',2,sample)])
    expect(recovered).toMatchObject({blocks:2,stop:'invalid',sound:{frames:32}})
    expect(await readFrames(recovered.sound,0,32)).toEqual([plane(.3,32)])
    await expect(fixture([mono],{asset:'take',channels:1})).rejects.toThrow(/prefix/)
    await expect(fixture([sample],{asset:'take',checked:1,channels:1})).rejects.toThrow(/prefix/)
    await expect(fixture([mono],{asset:'take',checked:2})).rejects.toThrow(/format/)
    expect(await fixture([mono,sample])).toMatchObject({blocks:1,stop:'invalid'})
  })

  it.each(['tape','pitch'] as const)('rejects altered %s timing before lookahead, despite a valid final mark',async speed=>{
    const config={asset:'take',checked:1,channels:2,speed}
    const sample={audio:[plane(.15,8192),plane(-.4,8192)],timing:timing()}
    const a=checkedBlock('take',0,sample)
    const b=checkedBlock('take',1,sample)
    const original=await fixture([a],config)
    expect(await fixture([a,b],config)).toMatchObject({blocks:2,sound:{frames:12288}})
    const map=timing()
    map[12]++
    const prefix=await fixture([a,{...b,samples:{...sample,timing:map}}],config)
    expect(prefix).toMatchObject({blocks:1,stop:'invalid',sound:{frames:6144}})
    expect(await readFrames(prefix.sound,6000,144)).toEqual(await readFrames(original.sound,6000,144))
  })
})

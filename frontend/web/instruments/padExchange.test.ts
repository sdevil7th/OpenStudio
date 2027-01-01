import {expect,it} from 'vitest'
import {archiveAsync} from '../archive'
import {addTake,blank,readFrames} from '../session'
import {emptyBank,hits} from './padBank'
import {insertKit,readKit,writeKit} from './padExchange'

const signal=new AbortController().signal
function source(){
  const doc=addTake({...blank(),notes:'do not transfer'},'private','private name',0,12)
  const clip=doc.tracks[0].clips[0]
  clip.offset=2
  clip.length=6
  const bank=emptyBank()
  bank[3]={id:clip.id,shift:3,gain:.5,loop:true}
  bank[7]={id:clip.id,shift:-4,gain:.7,loop:false}
  const media=new Map([['private',[new Float32Array([.5,.5,.1,.2,.3,.4,.3,.1,.5,.5,.5,.5])]]])
  return {state:{doc,media},bank}
}
it('exports only assigned spans, deduplicates pitches and rebinds new identities with the same preview',async()=>{
  const {state,bank}=source()
  const blob=await writeKit(state,bank,signal)
  const text=await blob.text()
  for(const secret of ['private','do not transfer',state.doc.id,bank[3]!.id])expect(text).not.toContain(secret)
  const pack=await readKit(blob,signal)
  expect(pack.clips).toHaveLength(1)
  expect(await readFrames(pack.media.get(pack.clips[0].asset)!,0,6)).toEqual([new Float32Array([.1,.2,.3,.4,.3,.1])])
  const next=insertKit(state,pack)
  expect(next.doc.tracks[1].muted).toBe(true)
  expect(next.doc.pads![3]!.id).not.toBe(bank[3]!.id)
  expect(next.doc.pads![3]!.id).toBe(next.doc.pads![7]!.id)
  for(const i of [3,7]){
    const [left]=await hits(state,[bank[i]!],signal)
    const [right]=await hits(next,[next.doc.pads![i]!],signal)
    expect(right.sound).toEqual(left.sound)
  }
  expect(state.media.size).toBe(1)
  expect(state.doc.tracks).toHaveLength(1)
})
it('refuses an ordinary project, oversize input, missing source and abort',async()=>{
  const {state,bank}=source()
  await expect(readKit(await archiveAsync({...state.doc,pads:bank},state.media),signal)).rejects.toThrow(/pad kit/)
  await expect(readKit({size:70*1024*1024} as Blob,signal)).rejects.toThrow(/size/)
  await expect(writeKit(state,bank,AbortSignal.abort())).rejects.toHaveProperty('name','AbortError')
  bank[3]!.id='missing'
  await expect(writeKit(state,bank,signal)).rejects.toThrow(/Reassign/)
})

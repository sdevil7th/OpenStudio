import {afterEach,expect,it,vi} from 'vitest'
import {CommandManager} from '../../src/store/commands/CommandManager'
import {planMotion,applyMotion} from './pictureMotion'
import {picturePackage,pictureTimeline} from '../render/picturePackage'
import {waveHeader} from '../stream/containers'
import {pictureIdentity,rememberEdit,segmentAt,splitPicture} from './pictureSegments'
import {linkMetadata,recall,remember,validSegments,type PictureLink} from './pictureSync'

const file=new File(['fake video'],'private-local.webm',{lastModified:5})
const before:PictureLink={at:0,length:100,file}
const rows=[{at:-5,trim:{from:10,to:30}},{at:20,trim:{from:0,to:10}}]
const after:PictureLink={...before,at:-5,segments:rows,fingerprint:'a'.repeat(64)}
afterEach(()=>vi.unstubAllGlobals())

it('splits at a signed sample boundary, excludes ends and leaves timeline gaps blank',()=>{
  const next=splitPicture(rows,0,-4,100)
  expect(next).toEqual([{at:-5,trim:{from:10,to:11}},{at:-4,trim:{from:11,to:30}},rows[1]])
  expect(rows[0].trim).toEqual({from:10,to:30})
  for(const point of [-6,15,19,30])expect(segmentAt(next,point)).toBeUndefined()
  for(const [index,point] of [-5,-4,20].entries())expect(segmentAt(next,point)).toBe(next[index])
  for(const at of [-5,15,-4.2])expect(()=>splitPicture(rows,0,at,100)).toThrow()
  const full=Array.from({length:32},(_,i)=>({at:i*2,trim:{from:0,to:2}}))
  expect(()=>splitPicture(full,0,1,100)).toThrow('32')
  expect(validSegments([...full,{at:64,trim:{from:0,to:1}}],100)).toBe(false)
})

it('rejects overlapping, invalid, empty, reordered and stale local edits',()=>{
  for(const at of [14,2.5,NaN,-10])
    expect(validSegments([rows[0],{...rows[1],at}],100)).toBe(false)
  expect(validSegments(rows,29)).toBe(false)
  expect(validSegments([],100)).toBe(false)
  expect(validSegments([rows[1],rows[0]],100)).toBe(false)
  expect(()=>linkMetadata({...after,fingerprint:undefined})).toThrow()
  expect(()=>linkMetadata({...after,at:0})).toThrow()
  expect(()=>pictureTimeline({...after,length:29},40)).toThrow()
  expect(()=>pictureTimeline({...after,at:0},40)).toThrow()
})

it('compares local content even when the file name, size and modified time match',async()=>{
  const ctl=new AbortController()
  const changed=new File(['fake movie'],file.name,{lastModified:file.lastModified})
  expect(changed.size).toBe(file.size)
  const id=await pictureIdentity(file,ctl.signal)
  expect(id).toMatch(/^[a-f0-9]{64}$/)
  const renamed=new File([file],'replacement-name.webm',{lastModified:1337})
  const percent=vi.fn()
  expect(await pictureIdentity(renamed,ctl.signal,percent)).toBe(id)
  expect(percent).toHaveBeenLastCalledWith(100)
  expect(await pictureIdentity(changed,ctl.signal)).not.toBe(id)
  ctl.abort()
  await expect(pictureIdentity(file,ctl.signal)).rejects.toMatchObject({name:'AbortError'})
})

it('replays a local edit only on the same file without restoring a forgotten permission',()=>{
  let stored:string|null=null
  vi.stubGlobal('localStorage',{setItem:(_:string,v:string)=>{stored=v},getItem:()=>stored,removeItem:()=>{stored=null}})
  const history=new CommandManager(24)
  let current=after
  remember('project',current)
  rememberEdit(history,'project',before,after,v=>{current=v})
  expect(history.undo()).toBe(true)
  expect(current).toBe(before)
  expect(recall('project')).toEqual(linkMetadata(before))
  expect(history.redo()).toBe(true)
  expect(current).toBe(after)
  expect(recall('project')).toEqual(linkMetadata(after))
  remember('project',before)
  expect(history.undo()).toBe(false)
  expect(current).toBe(after)
  remember('project')
  expect(history.undo()).toBe(true)
  expect(current).toBe(before)
  expect(stored).toBeNull()
})

it('clips segments against the WAV, preserves gaps, and keeps video data and file identity out of the ZIP',async()=>{
  const link={...after,segments:[...rows,{at:88,trim:{from:5,to:9}}]}
  expect(pictureTimeline(link,25)).toEqual({version:2,rate:48000,mixFrames:25,sourceFrames:100,segments:[
    {...rows[0],segment:1,audio:{from:0,to:15},picture:{from:15,to:30}},
    {...rows[1],segment:2,audio:{from:20,to:25},picture:{from:0,to:5}},
    {...link.segments[2],segment:3,audio:null,picture:null},
  ]})
  const mix=new Blob([waveHeader(2,25,16),new Uint8Array(25*4)])
  const result=await picturePackage(link,mix,new AbortController().signal,()=>{})
  const text=await result.text()
  expect(text).toContain('Timing.json')
  expect(text).toContain('leave picture gaps black')
  expect(text).toContain('Segment 3 · Outside the mix')
  expect(text).not.toMatch(/private-local|fake video|a{64}|ffmpeg/)
})

it('moves all cuts together, detaches on relink and leaves a conflicting remembered position alone',()=>{
  let stored:string|null=null
  vi.stubGlobal('localStorage',{setItem:(_:string,v:string)=>{stored=v},getItem:()=>stored,removeItem:()=>{stored=null}})
  const active={link:after,history:new CommandManager(24),token:Symbol()}
  const move=planMotion(active,7)
  expect(()=>planMotion(active,0)).toThrow()
  expect(()=>planMotion(active,Number.MAX_SAFE_INTEGER)).toThrow()
  const show=vi.fn()
  expect(applyMotion(active,move,'project',false,show)).toBe('')
  expect(active.link.segments?.map(s=>s.at)).toEqual([2,27])
  expect(stored).toBeNull()
  remember('project',before)
  expect(applyMotion(active,move,'project',true,show)).toContain('unchanged')
  expect(active.link).toEqual(after)
  expect(recall('project')).toEqual(linkMetadata(before))
  active.token=Symbol()
  expect(applyMotion(active,move,'project',false,show)).toContain('left in place')
  expect(show).toHaveBeenCalledTimes(2)
})

it('stops a stalled video read without publishing late verification progress',async()=>{
  vi.useFakeTimers()
  const clip=new File(['local clip'],'source.webm')
  const progress=vi.fn()
  let release!:(bytes:ArrayBuffer)=>void
  const slice=new Blob(['local clip'])
  slice.arrayBuffer=()=>new Promise(resolve=>{release=resolve})
  clip.slice=()=>slice
  try {
    const pending=expect(pictureIdentity(clip,new AbortController().signal,progress)).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(15000)
    await pending
    release(new ArrayBuffer(clip.size))
    await vi.advanceTimersByTimeAsync(1)
    expect(progress).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

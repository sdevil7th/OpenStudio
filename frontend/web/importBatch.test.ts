import {it,expect} from 'vitest'
import {stageFiles,arrange} from './importBatch'
import {addTake,blank,BYTE_LIMIT,FRAME_LIMIT,PROJECT_LIMIT,type Media} from './session'

const files=['First.wav','Second.wav','Last.wav'].map(name=>({name} as File))
const workspace=()=>({doc:addTake(blank(),'v','old',0,20),media:new Map([['v',[new Float32Array(20)]]]) as Media})
const progress=()=>{}
const decode=async()=>[new Float32Array(10)]
it('keeps repeated names distinct, resolves alignment at the requested frame and never modifies the original song',async()=>{
  const before=workspace(), signal=new AbortController().signal
  const stage=await stageFiles([files[0],files[0]],before,6,300,signal,decode,progress)
  const result=arrange(stage,stage.items,'cursor',false)
  expect(result.snapshot.doc.tracks.slice(1).map(t=>t.clips[0].start)).toEqual([6,6])
  expect(arrange(stage,stage.items,'end',true).snapshot.doc.tracks[2].clips[0].start).toBe(30)
  expect(result.snapshot.media.size).toBe(3)
  expect(before.media.size).toBe(1)
  expect(before.doc.tracks).toHaveLength(1)
  expect(()=>arrange({...stage,position:FRAME_LIMIT-10},stage.items,'cursor',true)).toThrow()
})
it('limits cumulative allocations and reports an incomplete import for tempo review',async()=>{
  const stage=await stageFiles(files,workspace(),0,160,new AbortController().signal,decode,progress)
  expect(stage.items[2].error).toMatch(/space/)
  expect(arrange(stage,stage.items,'cursor',false).partial).toBe(true)
  expect(()=>arrange(stage,[stage.items[2]],'start',false)).toThrow(/readable/)
  expect(()=>arrange(stage,[stage.items[1],stage.items[1]],'start',false)).toThrow(/conflict/)
})
it('aborts between decodes without publishing an earlier file',async()=>{
  const before=workspace(), controller=new AbortController()
  let calls=0
  await expect(stageFiles(files,before,0,300,controller.signal,async()=>{
    if(++calls===2) controller.abort()
    return decode()
  },progress)).rejects.toHaveProperty('name','AbortError')
  expect(calls).toBe(2)
  expect(before.media.size).toBe(1)
})

it('gives single-file recovery advice for the actual storage limit without changing the session',async()=>{
  // A large source descriptor needs no actual PCM allocation for the rejection path.
  const large=async()=>({kind:'pcm-f32' as const,frames:BYTE_LIMIT/4+1,planes:[{size:BYTE_LIMIT+4} as Blob]})
  const before=workspace()
  await expect(stageFiles([files[0]],before,0,BYTE_LIMIT,new AbortController().signal,large,progress))
    .rejects.toThrow(/64 MiB.*decoded audio.*shorter clip.*regular window/)
  await expect(stageFiles([files[0]],before,0,100,new AbortController().signal,decode,progress))
    .rejects.toThrow(/space.*shorter clip/)
  const stereo=async()=>({kind:'pcm-f32' as const,frames:FRAME_LIMIT,planes:Array(2).fill({size:FRAME_LIMIT*4} as Blob)})
  const batch=await stageFiles(files,before,0,PROJECT_LIMIT,new AbortController().signal,stereo,progress)
  expect(batch.items[1].error).toMatch(/space.*fewer files/)
  expect(before.doc.tracks).toHaveLength(1)
  expect(before.media.size).toBe(1)
})

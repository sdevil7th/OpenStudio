import {afterEach,expect,it,vi} from 'vitest'
import {Library} from './library'
import {checkedBlock} from './journalPrefix'
import {RecordingProgress,recordedSummary,storageWarning,type RecordedPrefix} from './recordingProgress'

afterEach(()=>{vi.restoreAllMocks()})

it('publishes the first confirmed block, coalesces live changes and flushes the exact short tail once',async()=>{
  const updates:RecordedPrefix[]=[]
  let now=0
  vi.spyOn(performance,'now').mockImplementation(()=>now)
  const journal=new RecordingProgress(value=>{updates.push(value)})
  journal.finish()
  for(let i=0;i<4;i++){journal.committed(8192);now+=170}
  journal.committed(79)
  journal.finish()
  journal.finish()
  await Promise.resolve()
  expect(updates).toEqual([
    {blocks:1,frames:8192},{blocks:4,frames:32768},{blocks:5,frames:32847}
  ])
  expect(recordedSummary(journal.prefix)).toContain('00:00.684')
})

it('isolates synchronous and asynchronous observer failures from confirmed writes',async()=>{
  let n=0
  const journal=new RecordingProgress(()=>{
    if(++n===1)throw Error('render failed')
    return Promise.reject(Error('display disconnected'))
  })
  journal.committed(8192)
  journal.committed(131)
  journal.finish()
  await Promise.resolve()
  expect(n).toBe(2)
  expect(journal.prefix).toEqual({blocks:2,frames:8323})
})

it('counts project time once for a stereo clock-follow block only after the strict transaction completes',async()=>{
  const add=vi.fn(),put=vi.fn()
  const tx={objectStore:()=>({add,put}),oncomplete:()=>{},onabort:()=>{}}
  const transaction=vi.fn(()=>tx)
  const library=Object.create(Library.prototype) as Library
  Object.assign(library,{
    db:{transaction},activeDraft:{checked:1,asset:'take'},speed:'pitch',channels:2,nextBlock:0,recordedFrames:0,
  })
  const sample={audio:[new Float32Array(256),new Float32Array(256)],timing:new Uint16Array([110,203])}
  const progress=new RecordingProgress()
  const append=()=>library.append(progress.blocks,sample).then(frames=>progress.committed(frames))
  const first=append()
  await Promise.resolve()
  expect(transaction).toHaveBeenCalledWith(['chunks','info'],'readwrite',{durability:'strict'})
  expect(add).toHaveBeenCalledWith(checkedBlock('take',0,sample),0)
  expect(put).toHaveBeenCalledWith([1,203],'recording-through')
  expect(progress.blocks).toBe(0)
  tx.oncomplete()
  await first
  expect(progress.prefix).toEqual({blocks:1,frames:203})
  const second=append()
  expect(put).toHaveBeenLastCalledWith([2,406],'recording-through')
  tx.onabort()
  await expect(second).rejects.toThrow(/interrupted/)
  expect(progress.prefix).toEqual({blocks:1,frames:203})
  expect(storageWarning(new DOMException('','QuotaExceededError'))).toContain('full')
  expect(storageWarning(new Error('IO error'))).not.toContain('full')
})

it('aborts both stores when receipt submission throws after a queued audio write',async()=>{
  const add=vi.fn(),put=vi.fn(()=>{throw new DOMException('Full','QuotaExceededError')})
  const abort=vi.fn(():void=>{tx.onabort()})
  const tx={objectStore:()=>({add,put}),oncomplete:()=>{},onabort:()=>{},abort}
  const library=Object.create(Library.prototype) as Library
  Object.assign(library,{db:{transaction:()=>tx},activeDraft:{checked:1,asset:'take'},channels:1,nextBlock:1,recordedFrames:8192})
  const samples=new Float32Array(5)
  await expect(library.append(1,samples)).rejects.toMatchObject({name:'QuotaExceededError'})
  expect(add).toHaveBeenCalledWith(checkedBlock('take',1,samples),1)
  expect(put).toHaveBeenCalledWith([2,8197],'recording-through')
  expect(abort).toHaveBeenCalledOnce()
  expect(library).toMatchObject({nextBlock:1,recordedFrames:8192})
})

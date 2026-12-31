import {it,expect} from 'vitest'
import {checkResumeCapacity,checkCapacity,reservedBytes,type Job} from './storage'
import {PROJECT_LIMIT} from '../session'

const job:Job={id:'a',name:'Print.zip',batch:true,names:['a.wav','b.wav'],revision:1,
  input:1000,bytes:4000,created:1,completed:1,written:1000,format:{source:'tracks',depth:16,channels:2}}

it('reserves input, pending bytes and workspace margin without double counting written files',()=>{
  expect(reservedBytes(job)).toBe(5000)
  const available=32*1024*1024+3000+5000
  expect(()=>checkCapacity([job],job,{usage:100,quota:available+100})).not.toThrow()
  expect(()=>checkCapacity([job],job,{usage:101,quota:available+100})).toThrow(/space/)
  const complete={...job,completed:2}
  expect(reservedBytes(complete)).toBe(1000)
  expect(()=>checkCapacity([complete],job,{usage:0,quota:available-3000})).not.toThrow()
})
it('limits the combined job count and rejects oversize inputs even without a storage estimate',()=>{
  expect(()=>checkCapacity([job,job,job,job],job)).toThrow(/four/)
  expect(()=>checkCapacity([job],{...job,input:PROJECT_LIMIT})).toThrow(/1 GiB/)
  expect(()=>checkCapacity([job],{...job,input:PROJECT_LIMIT-9000})).not.toThrow()
})

it('reserves workspace margin only once and accepts an unavailable quota on resume',()=>{
  const bytes=3000,available=32*1024*1024+bytes
  expect(()=>checkResumeCapacity(available,bytes)).not.toThrow()
  expect(()=>checkResumeCapacity(available-1,bytes)).toThrow(/Free storage/)
  expect(()=>checkResumeCapacity(0,bytes)).toThrow(/Free storage/)
  expect(()=>checkResumeCapacity(undefined,bytes)).not.toThrow()
})

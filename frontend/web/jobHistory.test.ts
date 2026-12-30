import {expect,it} from 'vitest'
import {capacity,metadata,retain,type Envelope} from './jobHistory'

const envelope:Envelope={stage:'candidate',file:new Blob(['fixture.osjob']),
  brief:{kind:'music',project:'p1',start:4800,text:'private prompt',seed:0,tempo:123,seconds:30}}

it('indexes only settings, encrypted bytes and lifecycle, never the prompt or file',()=>{
  const row=metadata(envelope)
  expect(row).toMatchObject({project:'p1',start:4800,seed:0,tempo:123,seconds:30,stage:'candidate',size:13})
  expect(JSON.stringify(row)).not.toMatch(/private prompt|fixture|text|code/i)
})
it('reserves working room and enforces both history ceilings across projects',()=>{
  const row=metadata(envelope)
  const MiB=1024*1024
  expect(()=>capacity([row],64*MiB-row.size)).not.toThrow()
  expect(()=>capacity([row],64*MiB-row.size+1)).toThrow(/64 MiB/)
  expect(()=>capacity(Array(32).fill(row),1)).toThrow(/32 copies/)
  expect(()=>capacity([row],1,{quota:34*MiB,usage:2*MiB})).toThrow(/space/)
})

it('refuses a short encrypted reread before opening the history database',async()=>{
  const file=new Blob(['encrypted bytes'])
  file.arrayBuffer=async()=>new ArrayBuffer(file.size-1)
  await expect(retain({...envelope,file})).rejects.toThrow(/incomplete/)
})

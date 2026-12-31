import {it,expect,vi} from 'vitest'
import {nativeJob, type RenderPort} from './deviceRender'

function fake(){
  const sent:Record<string,unknown>[]=[]
  const port:RenderPort={onmessage:null,postMessage:data=>sent.push(JSON.parse(data))}
  function reply(data:object){port.onmessage?.({data:JSON.stringify({id:sent[0].id,...data})})}
  return {sent,port,reply}
}

it('pulls one bounded WAV chunk at a time and rejects messages from another job',async()=>{
  const {sent,port,reply}=fake()
  const job=nativeJob(port,'music',{seed:0},new AbortController().signal)
  expect(sent[0].seed).toBe(0)
  reply({id:'retired',error:'models'})
  reply({chunk:btoa('RIFF')})
  expect(sent[1]).toEqual({op:'next',id:sent[0].id,offset:4})
  reply({last:btoa('wave')})
  expect(await (await job).audio?.text()).toBe('RIFFwave')
  expect(port.onmessage).toBeNull()
})

it('retains ownership while busy and releases it on user cancel, invalid chunks and heat',async()=>{
  const {sent,port,reply}=fake()
  const control=new AbortController()
  const job=nativeJob(port,'music',{},control.signal)
  await expect(nativeJob(port,'status',{},control.signal)).rejects.toThrow('running')
  control.abort()
  await expect(job).rejects.toThrow('cancelled')
  expect(sent.at(-1)).toEqual({id:sent[0].id,op:'cancel'})
  for(const response of [{chunk:'a'.repeat(131073)},{error:'heat'},{last:'?'}]){
    const p=nativeJob(port,'music',{},new AbortController().signal)
    reply({...response,id:sent.at(-1)?.id})
    await expect(p).rejects.toThrow('error' in response?'warm':'render')
    expect(port.onmessage).toBeNull()
  }
})

it('times out a missing native status reply and refuses an already retired page',async()=>{
  const {port,sent}=fake()
  const controller=new AbortController()
  vi.useFakeTimers()
  try{
    const pending=expect(nativeJob(port,'status',{},controller.signal)).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(6000)
    await pending
    expect(port.onmessage).toBeNull()
    controller.abort()
    await expect(nativeJob(port,'music',{},controller.signal)).rejects.toThrow()
    expect(sent).toHaveLength(2)
  }finally{vi.useRealTimers()}
})

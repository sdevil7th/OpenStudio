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

it('admits only a bounded and unambiguous list of installed voices and fails closed on an engine change',async()=>{
  const entry={name:'en-GB-local',tag:'en-GB',engine:'offline'}
  for(const voices of [null,[entry,entry],[{...entry,engine:null}],Array(513).fill(entry),[{...entry,name:'a'.repeat(161)}]]){
    const {port,reply}=fake()
    const list=nativeJob(port,'voices',{language:'en'},new AbortController().signal)
    reply({voices})
    await expect(list).rejects.toThrow('speech is unavailable')
    expect(port.onmessage).toBeNull()
  }
  const {port,reply,sent}=fake()
  const list=nativeJob(port,'voices',{language:'en'},new AbortController().signal)
  expect(sent[0]).toEqual({id:expect.any(String),op:'voices',language:'en'})
  reply({voices:[entry]})
  await expect(list).resolves.toEqual({voices:[entry]})
  const audio=nativeJob(port,'speech',entry,new AbortController().signal)
  reply({id:sent[1].id,error:'voice'})
  await expect(audio).rejects.toThrow('Reload voices')
})

import { afterEach, expect, it, vi } from 'vitest'
import { requestUsb } from './androidMidi'
import { connectInput } from './controllerInput'

afterEach(()=>vi.useRealTimers())

function fixture(clock=false){
  const sent:{id:string;op:string;port?:string}[]=[]
  const bridge:Parameters<typeof requestUsb>[0]={postMessage:text=>sent.push(JSON.parse(text)),onmessage:null}
  const owner=new AbortController()
  const access=requestUsb(bridge,owner.signal,clock)
  const reply=(packet:object)=>bridge.onmessage?.(new MessageEvent('message',{data:JSON.stringify({id:sent[0].id,...packet})}))
  const ports=[{key:'device-8-0',name:'USB Keys'},{key:'device-8-1',name:'Faders'}]
  async function discover(){
    reply({type:'list',ports})
    const devices=await access
    return devices.inputs.get(ports[1].key)!
  }
  return {bridge,sent,owner,access,reply,ports,discover}
}

it('opens only the chosen input, bounds the clock and disconnects on removal',async()=>{
  const {sent,discover,owner,reply,bridge}=fixture()
  const port=await discover()
  expect(sent.map(p=>p.op)).toEqual(['list'])
  const receive=vi.fn(), lost=vi.fn()
  port.addEventListener('statechange',lost)
  const open=connectInput(port,owner.signal,receive)
  expect(sent[1]).toEqual({id:sent[0].id,op:'open',port:'device-8-1'})
  reply({type:'ready'})
  await open
  for(const status of [0x90,0xa0,0xaf,0x80,0xb5,0xe2]) {
    const bytes=[status,60,48]
    reply({type:'data',bytes,age:1})
    expect(receive).toHaveBeenLastCalledWith(Uint8Array.from(bytes),expect.any(Number))
  }
  reply({type:'closed'})
  reply({type:'data',bytes:[0xb0,1,2],age:0})
  expect(receive).toHaveBeenCalledTimes(6)
  expect(lost).toHaveBeenCalledOnce()
  expect(port.state).toBe('disconnected')
  expect(bridge.onmessage).toBeNull()
})

it('stops an opening device before a late reply can attach and retires the old callback',async()=>{
  const {bridge,sent,discover,owner}=fixture()
  const port=await discover(),old=bridge.onmessage!
  const open=connectInput(port,owner.signal,vi.fn())
  owner.abort()
  await expect(open).rejects.toMatchObject({name:'AbortError'})
  expect(sent.map(p=>p.op)).toEqual(['list','open','close'])
  const next=new AbortController()
  const fresh=requestUsb(bridge,next.signal)
  const handler=bridge.onmessage!
  const message=new MessageEvent('message',{data:JSON.stringify({id:sent[0].id,type:'ready'})})
  old(message)
  handler(message)
  expect(bridge.onmessage).toBe(handler)
  next.abort()
  await expect(fresh).rejects.toMatchObject({name:'AbortError'})
})

it('rejects duplicate port keys and times out on a silent host',async()=>{
  const {access,reply,ports}=fixture()
  reply({type:'list',ports:[ports[0],ports[0]]})
  await expect(access).rejects.toThrow()
  vi.useFakeTimers()
  const idle=fixture()
  vi.advanceTimersByTime(8100)
  await expect(idle.access).rejects.toThrow()
  expect(idle.sent.map(p=>p.op)).toEqual(['list','close'])
})

it.each([[0xf0,1,0],[0x90,128,1],[0xb0,1,-1],[0xe0,55,66.5]])('closes on invalid channel packet %i',async(a,b,c)=>{
  const {discover,owner,reply,sent}=fixture()
  const port=await discover()
  const receive=vi.fn()
  const open=connectInput(port,owner.signal,receive)
  reply({type:'ready'})
  await open
  reply({type:'data',bytes:[a,b,c],age:0})
  expect(receive).not.toHaveBeenCalled()
  expect(sent.at(-1)?.op).toBe('close')
  expect(port.state).toBe('disconnected')
})

it('releases a disconnected ID before the old panel closes without retiring the replacement',async()=>{
  const old=fixture(), current=fixture()
  const open=connectInput(await old.discover(),old.owner.signal,vi.fn())
  old.reply({type:'ready'})
  await open
  old.reply({type:'closed'})
  const receive=vi.fn()
  const next=connectInput(await current.discover(),current.owner.signal,receive)
  current.reply({type:'ready'})
  await next
  old.owner.abort()
  current.reply({type:'data',bytes:[0x90,60,80],age:1})
  expect(receive).toHaveBeenCalledOnce()
  current.owner.abort()
  expect(current.sent.map(p=>p.op)).toEqual(['list','open','close'])
})

it('reconstructs MIDI quarter frames only from validated clock messages',async()=>{
  const {owner,discover,reply}=fixture(true)
  const port=await discover(),receive=vi.fn()
  const open=connectInput(port,owner.signal,receive)
  reply({type:'ready'})
  await open
  reply({type:'clock',status:241,quarter:118,elapsed:0})
  expect(receive).toHaveBeenCalledWith(Uint8Array.of(241,118),expect.any(Number))
  reply({type:'clock',status:241,quarter:128,elapsed:1})
  expect(receive).toHaveBeenCalledTimes(1)
  expect(port.state).toBe('disconnected')
})

it.each([false,true])('admits only a single 0xff reset byte in the selected USB mode (clock %s)',async clock=>{
  const {discover,owner,reply,sent}=fixture(clock)
  const port=await discover(), receive=vi.fn()
  const open=connectInput(port,owner.signal,receive)
  reply({type:'ready'})
  await open
  const reset=clock?{type:'clock',status:255,elapsed:0}:{type:'data',bytes:[255],age:0}
  reply({...reset,id:'retired'})
  expect(receive).not.toHaveBeenCalled()
  reply(reset)
  expect(receive).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(255),expect.any(Number))
  reply({...reset,bytes:[255,0,0]})
  expect(receive).toHaveBeenCalledOnce()
  expect(sent.at(-1)?.op).toBe('close')
  expect(port.state).toBe('disconnected')
})

it.each([false,true])('closes on a stale or future USB reset timestamp in clock mode %s',async clock=>{
  const {discover,owner,reply}=fixture(clock)
  const port=await discover(),receive=vi.fn()
  const open=connectInput(port,owner.signal,receive)
  reply({type:'ready'})
  await open
  reply(clock?{type:'clock',status:255,elapsed:1e9}:{type:'data',bytes:[255],age:2001})
  expect(port.state).toBe('disconnected')
  expect(receive).not.toHaveBeenCalled()
})

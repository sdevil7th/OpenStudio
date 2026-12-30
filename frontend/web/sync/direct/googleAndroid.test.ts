import { expect, it } from 'vitest'
import { androidCode } from './googleAndroid'

function setup() {
  let message=''
  const bridge: Parameters<typeof androidCode>[0] = {
    onmessage:null,
    postMessage: value => { message=value },
  }
  return { bridge, request:()=>message, reply:(data:string)=>bridge.onmessage?.(new MessageEvent('message',{data})) }
}

it('ignores stale callbacks, accepts exactly one correlated response, and only requests recovery explicitly',async()=>{
  const {bridge,request,reply}=setup()
  const first=androidCode(bridge)
  const id=request().split(':')[0]
  expect(request()).toBe(id+':connect')
  await expect(androidCode(bridge)).rejects.toThrow(/previous/)
  reply('unrelated:code:invalid')
  reply(id+':code:example/token')
  expect(await first).toBe('example/token')
  expect(bridge.onmessage).toBeNull()
  const second=androidCode(bridge,true)
  expect(request()).toMatch(/:recover$/)
  reply(id+':code:late')
  reply(request().split(':')[0]+':cancelled')
  await expect(second).rejects.toThrow(/cancelled/)
})
it.each(['disabled','busy','failed','code:','code:foo bar','code:\n'])('releases the channel after %s',async value=>{
  const {bridge,request,reply}=setup()
  const session=androidCode(bridge)
  reply(request().split(':')[0]+':'+value)
  await expect(session).rejects.toThrow()
  expect(bridge.onmessage).toBeNull()
})
it('handles a dead activity and broken transport',async()=>{
  const {bridge,request}=setup()
  await expect(androidCode(bridge,false,5)).rejects.toThrow(/timed out/)
  expect(request()).toMatch(/^[a-f0-9-]{36}:cancel$/)
  bridge.postMessage=()=>{throw Error()}
  await expect(androidCode(bridge)).rejects.toThrow(/unavailable/)
  expect(bridge.onmessage).toBeNull()
})

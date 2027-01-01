import {expect,it,vi} from 'vitest'
import {blank} from '../session'
import {destinations} from './targets'
import {Surface,feedbackValues} from './feedback'
import type {Binding} from './mapping'

it('allows only supported absolute CCs in the selected channel and skips switches',()=>{
  const doc=blank()
  const binding:Binding={kind:'cc',target:'master/volume',number:7,channel:2}
  const list:Binding[]=[binding,{...binding,number:32},{...binding,number:101},{...binding,number:64},
    {...binding,kind:'note',number:30},{...binding,channel:3},{...binding,target:'master/mute',number:16}]
  expect([...feedbackValues(doc,destinations(doc),list,2).keys()]).toEqual([135])
})
it('batches changed positions, rejects echoes and avoids sending incoming values back',()=>{
  const send=vi.fn()
  const surface=new Surface({name:'Board',send,close(){},clear(){}})
  const frame=new Map(Array.from({length:12},(_,n)=>[16+n,64]))
  surface.flush(frame,50)
  expect(send).toHaveBeenCalledTimes(8)
  surface.flush(frame,100)
  surface.flush(frame,150)
  expect(send).toHaveBeenCalledTimes(12)
  expect(surface.echo(Uint8Array.of(176,16,64),150)).toBe(true)
  expect(surface.echo(Uint8Array.of(176,16,64),200)).toBe(false)
  expect(surface.echo(Uint8Array.of(176,16,96),210)).toBe(false)
  frame.set(16,96)
  surface.flush(frame,220)
  expect(send).toHaveBeenCalledTimes(12)
  frame.set(16,32)
  surface.flush(frame,270)
  expect(send).toHaveBeenLastCalledWith([176,16,32])
})

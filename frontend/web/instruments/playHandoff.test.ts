import {expect,it} from 'vitest'
import {atRest,followControl,initialControls,pedalMatches} from './playHandoff'
import {emptyPattern} from './pattern'
import {MidiTake} from './take'

it('moves the held controls to the first note without starting the clock or creating default lanes',()=>{
  const take=new MidiTake({...emptyPattern(),starter:'Concert grand'})
  const feed=(data:Uint8Array)=>take.receive(data,100)
  const events:Uint8Array[]=[]
  initialControls(atRest,data=>events.push(data))
  expect(events).toHaveLength(0)
  initialControls({expression:0,pressure:101,pedal:48},feed)
  expect(take.started).toBe(false)
  take.align(1050)
  take.receive(Uint8Array.of(144,60,100),1050)
  take.receive(Uint8Array.of(128,60,0),1300)
  expect(take.finish(1500).controls).toEqual(expect.arrayContaining([
    {step:0,lane:'pressure',value:101},{step:0,lane:'expression',value:0},{step:0,lane:'damper',value:48},
  ]))
})

it('shows external controller positions, honours split pedal ownership and handles reset',()=>{
  const control=(grand:boolean,...packets:number[][])=>packets.reduce(
    (state,packet)=>followControl(state,Uint8Array.from(packet),grand),atRest)
  const moves=[[176,64,105],[178,11,62],[208,77],[176,1,55],[225,12,65],[177,67,68],[176,74,58]]
  const active=control(false,...moves)
  expect(active).toEqual({pedal:105,expression:62,pressure:77,modulation:55,bend:140,soft:true,colour:58,sostenuto:false})
  expect(pedalMatches(active.pedal,true)).toBe(true)
  expect(pedalMatches(36,false)).toBe(true)
  expect(pedalMatches(0,false)).toBe(false)
  expect(pedalMatches(64,false)).toBe(false)
  expect(pedalMatches(64,true)).toBe(true)
  for(const cc of [120,123]){
    expect(control(false,...moves,[177,cc,0])).toEqual(active)
    expect(control(false,...moves,[176,cc,0]).pedal).toBe(0)
    expect(control(true,...moves,[176,66,127],[177,cc,0])).toEqual({...active,pedal:0,sostenuto:true})
    expect(control(true,...moves,[176,66,127],[176,cc,0])).toEqual({...active,pedal:0})
  }
  expect(control(true,...moves,[177,64,0]).pedal).toBe(0)
  expect(control(false,...moves,[177,64,0]).pedal).toBe(105)
  expect(control(false,...moves,[177,121,0])).toEqual({...atRest,pedal:105})
  expect(control(true,...moves,[177,121,0])).toEqual(atRest)
  expect(control(false,...moves,[176,121,0])).toEqual(atRest)
  expect(control(true,[176,11,254],[176,1],[225,12,255],[208],[144,60,12])).toBe(atRest)
})

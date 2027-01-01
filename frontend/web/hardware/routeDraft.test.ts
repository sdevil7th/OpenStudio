import {expect,it,vi} from 'vitest'
import {addTake,blank} from '../session'
import {disconnected,draftIssue,describeRoute} from './routeDraft'
import type {Connection} from './transport'

function fixture(){
  const doc=addTake(blank(),'take','Bass',0,96000)
  const track=doc.tracks[0]
  track.clips[0].pattern={version:1,voice:'keys',bars:1,tempo:120,notes:[{step:0,length:8,pitch:44,velocity:80}]}
  const route:Connection={clock:'transport',offset:-12,
    port:{name:'Synth',send:vi.fn(),clear:vi.fn(),close:vi.fn()},
    tracks:new Map([[track.id,{channel:1,zone:'lower',members:6,transpose:3,program:82,externalOnly:true}]])}
  const [draft]=disconnected([],doc.id,route)
  return {doc,track,route,draft}
}

it('remembers a detached recipe without port ownership or scheduled messages',()=>{
  const {doc,track,route,draft}=fixture()
  route.tracks.get(track.id)!.program=0
  expect(draftIssue(doc,draft)).toEqual('')
  expect(draft).not.toHaveProperty('port')
  expect(describeRoute(doc,draft)).toEqual([
    'Clock, position & transport · -12 ms','Bass · MPE lower · 6 members · Program 82 · 3 st · MIDI only',
  ])
  expect(route.port.send).not.toHaveBeenCalled()
  expect(route.port.clear).not.toHaveBeenCalled()
  expect(route.port.close).not.toHaveBeenCalled()
})

it('rejects stale targets, changed instruments and routing that hides new audio',()=>{
  const {doc,track,draft}=fixture()
  expect(draftIssue({...doc,id:'other'},draft)).toMatch(/another project/)
  expect(draftIssue({...doc,tracks:[]},draft)).toMatch(/track changed/)
  const clip=track.clips[0]
  track.clips.push({...clip,id:'added',pattern:undefined})
  expect(draftIssue(doc,draft)).toMatch(/silence audio/)
  clip.pattern!.voice='drums'
  expect(draftIssue(doc,draft)).toMatch(/pitched instrument/)
})

it('keeps at most four lost routes for the current session, most recent first',()=>{
  const {doc,route,draft}=fixture()
  let list=[draft]
  for(let i=1;i<=5;i++)list=disconnected(list,doc.id,{...route,port:{...route.port,name:'Synth '+i}})
  expect(list.map(d=>d.name)).toEqual(['Synth 5','Synth 4','Synth 3','Synth 2'])
  expect(disconnected(list,'another',route)).toHaveLength(1)
})

it('reviews the entire standard channel span that can receive program changes',()=>{
  const {doc,track,route}=fixture()
  track.layers=true
  track.clips.push({...track.clips[0],id:'next',start:6000})
  const [draft]=disconnected([],doc.id,{...route,tracks:new Map([[track.id,{
    channel:5,program:17,externalOnly:false,transpose:0}]])})
  expect(draftIssue(doc,draft)).toEqual('')
  expect(describeRoute(doc,draft)[1]).toBe('Bass · Ch 5–6 · Program 17 · Also local')
})

it('discloses the single-voice receiver range on a detached route and refuses a newly overlapping pattern',()=>{
  const {doc,track,route}=fixture()
  const [draft]=disconnected([],doc.id,{...route,tracks:new Map([[track.id,{
    channel:6,program:0,externalOnly:true,transpose:0,monoRange:12}]])})
  expect(describeRoute(doc,draft)[1]).toBe('Bass · Ch 6 · Single voice ±12 st · Pressure and CC74 · MIDI only')
  expect(draftIssue(doc,draft)).toBe('')
  track.clips[0].pattern!.notes.push({step:4,length:8,pitch:72,velocity:99})
  expect(draftIssue(doc,draft)).toMatch(/overlap/)
  expect(route.port.send).not.toHaveBeenCalled()
})

import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {addTake,blank,PROJECT_LIMIT} from '../session'
import {ControllerState} from '../hardware/controllerState'
import {score} from '../hardware/score'
import {arrangeSong,repeatPattern,sessionMidi,type ArrangementContext} from './arrange'
import {excerptFor,midiPattern,readMidi,writeMidi} from './midi'
import {emptyPattern,localStep,patternFrames,validatePattern,type Control,type Pattern} from './pattern'
import {pack,unpack} from './recipe'
import {VoiceBank} from './render'
import {MidiTake} from './take'

const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
const hit=(pitch:number,step=0)=>({pitch,velocity:100,step,length:1})
const kit:Pattern={...emptyPattern(),starter:'Acoustic kit',voice:'drums',notes:[hit(46)]}
const hat=(step:number,value:number):Control=>({lane:'hat',step,value})
const context:ArrangementContext={frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,
  commit:async()=>{throw Error('unexpected commit')}}

it('captures CC4 including before a strike, across channels, resets, ZIP, MIDI and song import',async()=>{
  const take=new MidiTake(kit)
  const send=(step:number,...bytes:number[])=>take.receive(Uint8Array.from(bytes),step*125)
  send(0,176,4,24)
  send(0,153,46,100)
  send(.7,185,4,50)
  send(1,176,4,125)
  send(2,185,123,0)
  send(3,185,120,0)
  send(4,176,121,0)
  send(6,153,26,100)
  send(7,185,4,90)
  const pattern=take.finish(9*125)
  expect(pattern.notes).toEqual([hit(46),hit(26,6)])
  expect(pattern.controls).toEqual([hat(0,24),hat(1,125),hat(4,0),hat(7,90)])
  expect(unpack(pack(pattern))).toEqual(pattern)
  const file=writeMidi(pattern)
  const song=await readMidi(file)
  const excerpt=midiPattern(song,excerptFor(song,0)).pattern
  expect(excerpt).toEqual(pattern)
  // The neutralizing event at the exclusive boundary belongs to the wire,
  // not to the editable pattern. Verify it precedes the end-of-track marker.
  expect([...new Uint8Array(await file.arrayBuffer()).slice(-7)]).toEqual([185,4,0,0,255,47,0])
  const arrangement=arrangeSong(context,song,[{index:0,voice:'drums'}])
  expect(arrangement.lanes[0].segments[0].pattern).toMatchObject(pattern)
  expect(bank.renderPattern(excerpt)).toEqual(bank.renderPattern(pattern))
})

it.each([26,46])('chokes both printed channels of open hat %i exactly at the CC4 threshold',pitch=>{
  const play=(value:number)=>bank.renderChannels({...kit,notes:[hit(pitch)],controls:[hat(1,value)]})
  const open=play(0),partial=play(111),closed=play(112)
  expect(closed).toHaveLength(2)
  for(let i=0;i<2;i++) {
    const at=localStep(kit,1)
    expect(closed[i].subarray(0,at)).toEqual(open[i].subarray(0,at))
    expect(open[i].subarray(at+1000).some(x=>x!==0)).toBe(true)
    expect(partial[i].subarray(at+1000).some(x=>x!==0)).toBe(true)
    expect(closed[i].subarray(at+1000).every(x=>x===0)).toBe(true)
  }
})

it('does not retimbre the rest of the kit or expose arbitrary drum controls',()=>{
  const rest={...kit,notes:[hit(22),hit(36),hit(38),hit(42),hit(44),hit(49)]}
  expect(bank.renderPattern({...rest,controls:[hat(0,127),hat(1,0)]})).toEqual(bank.renderPattern(rest))
  expect(()=>validatePattern({...kit,controls:[hat(0,128)]})).toThrow()
  expect(()=>validatePattern({...kit,controls:[hat(0,0),hat(0,127)]})).toThrow()
  expect(()=>validatePattern({...kit,controls:[{lane:'expression',step:0,value:0}]})).toThrow()
  expect(()=>validatePattern({...emptyPattern(),controls:[hat(0,0)]})).toThrow()
})

it('keeps the pedal on the hats when splitting and isolates separate MIDI kit layers',async()=>{
  const p={...kit,notes:[hit(22),hit(26),hit(36),hit(46)],controls:[hat(1,120)]}
  const lanes=repeatPattern(context,p,2,true).lanes
  expect(lanes).toHaveLength(2)
  for(const lane of lanes)for(const {pattern} of lane.segments){
    if(lane.name==='Hats'){
      expect(pattern.controls).toEqual(p.controls)
      expect(pattern.notes.map(n=>n.pitch)).toEqual([22,26,46])
    }else expect(pattern.controls).toBeUndefined()
  }
  let doc=addTake(blank(),'first','Kit A',0,patternFrames(kit))
  doc=addTake(doc,'second','Kit B',0,patternFrames(kit))
  doc.tracks[0].clips[0].pattern={...kit,controls:[hat(1,125)]}
  doc.tracks[1].clips[0].pattern={...kit,notes:[hit(26)],controls:[hat(1,39)]}
  const song=await readMidi(sessionMidi(doc))
  expect(song.parts).toHaveLength(2)
  expect(song.parts[0].port).not.toBe(song.parts[1].port)
  for(const [i,part] of song.parts.entries()) {
    const pattern=midiPattern(song,excerptFor(song,i)).pattern
    expect(pattern.controls).toEqual([hat(1,part.notes[0].pitch===46?125:39)])
  }
})

it('chases and neutralizes only delivered hi-hat changes on transport stop',()=>{
  const doc=addTake(blank(),'performance','Kit',0,patternFrames(kit))
  const track=doc.tracks[0]
  track.clips[0].pattern={...kit,notes:[hit(46,2)],controls:[hat(0,72),hat(3,122)]}
  const tracks=new Map([[track.id,{channel:10,transpose:0,program:0,externalOnly:false}]])
  const events=score(doc,{tracks,clock:'off',offset:0},6000,48000).events
  expect(Array.from(events).filter(e=>e.data[0]===185&&e.data[1]===4)
    .map(e=>[e.frame,...e.data])).toEqual([[6000,185,4,72],[18000,185,4,122],[48000,185,4,0]])
  const state=new ControllerState(),sent:number[][]=[]
  state.delivered([185,4,64])
  state.schedule([185,4,0],200)
  state.advance(170)
  state.release(8,false,b=>sent.push(b))
  state.release(9,false,b=>sent.push(b))
  expect(sent).toEqual([[185,4,0]])
  state.advance(201)
  state.release(9,false,b=>sent.push(b))
  expect(sent).toHaveLength(1)
})

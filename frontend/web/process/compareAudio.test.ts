import {afterEach,expect,it,vi} from 'vitest'
import {ClipComparison} from './compareAudio'

function setup(){
  const started:number[]=[]
  const switched:number[]=[]
  const resume=vi.fn(),close=vi.fn(),stop=vi.fn(),disconnect=vi.fn()
  class Context extends EventTarget{
    state='suspended'
    currentTime=5
    resume(){resume();this.state='running';return Promise.resolve()}
    close(){close();this.state='closed';return Promise.resolve()}
    createBuffer(_channels:number,length:number){return {getChannelData:()=>new Float32Array(length)}}
    createBufferSource(){return {disconnect,stop,connect:(gain:unknown)=>gain,start:(time:number)=>started.push(time)}}
    createGain(){return {connect:()=>{},gain:{
      cancelScheduledValues:()=>{},setTargetAtTime:(level:number)=>switched.push(level),
    }}}
  }
  vi.stubGlobal('AudioContext',Context)
  const player=new ClipComparison(vi.fn())
  return {player,resume,close,started,switched,stop,disconnect}
}
afterEach(()=>vi.unstubAllGlobals())

it('resumes in the gesture, starts both takes together and changes gain without replay',async()=>{
  const {player,resume,close,started,switched,stop,disconnect}=setup()
  const sound=[new Float32Array(100)],other=[new Float32Array(100)]
  expect(await player.beginPrepared(async()=>{
    expect(resume).toHaveBeenCalledOnce()
    return {sound,other}
  },vi.fn())).toBe(true)
  expect(started).toEqual([5.015,5.015])
  expect(player.switchTo(other)).toBe(true)
  expect(player.switchTo(sound)).toBe(true)
  expect(switched).toEqual([0,1,1,0])
  expect(started).toHaveLength(2)
  player.close()
  expect(stop).toHaveBeenCalledTimes(2)
  expect(disconnect).toHaveBeenCalledTimes(2)
  expect(stop.mock.invocationCallOrder[1]).toBeLessThan(close.mock.invocationCallOrder[0])
  expect(disconnect.mock.invocationCallOrder[1]).toBeLessThan(close.mock.invocationCallOrder[0])
  expect(player.switchTo(sound)).toBe(false)
  expect(close).toHaveBeenCalledOnce()
})

it('never schedules an abandoned read, including after a successful output resume',async()=>{
  const {player,started,close}=setup()
  let finish!:()=>void
  const read=new Promise<void>(resolve=>{finish=resolve})
  const job=player.beginPrepared(async()=>{
    await read
    return {sound:[new Float32Array(100)]}
  },vi.fn())
  await new Promise(resolve=>setTimeout(resolve,0))
  player.close()
  finish()
  expect(await job).toBe(false)
  expect(started).toEqual([])
  expect(close).toHaveBeenCalledOnce()
})

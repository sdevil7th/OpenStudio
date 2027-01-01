import { expect,it } from 'vitest'
import { addTake,blank,RATE } from '../session'
import { emptyBank,sources } from './padBank'
import { checkKeyboard,repairPad,SampleInput } from './sampleInput'

const bank=emptyBank()
for(const [i,root,low,high,soft,hard] of [[0,0,0,12,1,64],[1,0,0,12,65,127],[2,127,115,127,1,127]]){
  bank[i]={id:'id'+i,keys:{root,low,high,soft,hard},gain:.75,shift:0,loop:true,cycle:{from:100,to:1000}}
}

function instrument(){
  const events:(number|string)[][]=[]
  const input=new SampleInput(bank,(key,note,id)=>{
    events.push([id,note,key.index,key.pad.shift,key.pad.gain])
    return true
  },id=>events.push([id]))
  return {events,input,send:(...data:number[])=>input.receive(Uint8Array.from(data))}
}

it('retains MIDI endpoints, resolves the struck layer once and releases by channel and key',()=>{
  const {events,send}=instrument()
  send(0x90,0,64)
  send(0x91,0,65)
  send(0x9f,127,127)
  send(0x90,12,100)
  send(0x9f,13,100)
  send(0x9f,128,10)
  send(0x91,0,0)
  send(0x80,0,70)
  expect(events).toEqual([
    ['m0:0',0,0,0,.75*64/127],['m1:0',0,1,0,.75*65/127],
    ['m15:127',127,2,0,.75],['m0:12',12,1,12,.75*100/127],['m1:0'],['m0:0'],
  ])
})

it('retires same-note retriggers, sustained tails, natural note endings, panic and disconnect',()=>{
  const {events,input,send}=instrument()
  send(0x90,0,30)
  send(0xb0,64,127)
  send(0x90,0,0)
  expect(events).toHaveLength(1)
  send(0x90,0,100)
  expect(events[1]).toEqual(['m0:0'])
  send(0x91,1,90)
  send(0x90,0,0)
  send(0xb0,64,0)
  expect(events.at(-1)).toEqual(['m0:0'])
  send(0xb1,123,0)
  expect(events.at(-1)).toEqual(['m1:1'])
  send(0x90,3,127)
  input.finished('m0:3')
  send(0x91,4,127)
  send(0x91,6,50)
  input.panic()
  input.panic()
  expect(events.filter(e=>e.length===1)).toEqual([['m0:0'],['m0:0'],['m1:1'],['m1:4'],['m1:6']])
})

it('preflights the complete mapped bank and preserves valid loop markers on replacement',()=>{
  const source=sources(addTake(blank(),'a','Pad',0,26*RATE))[0]
  const clips=bank.slice(0,3).map(p=>({...source,id:p!.id}))
  const all=new Set([0,1,2])
  expect(()=>checkKeyboard(bank,clips,all)).not.toThrow()
  expect(()=>checkKeyboard(bank,clips.slice(0,2),all)).toThrow(/pad 3/)
  expect(()=>checkKeyboard(bank,clips.map(c=>({...c,length:300})),all)).toThrow(/loop/)
  expect(()=>checkKeyboard(bank,clips.map(c=>({...c,length:31*RATE})),all)).toThrow(/Trim/)
  expect(()=>checkKeyboard(bank.map(p=>p&&{...p,loop:false}),clips,all)).toThrow(/48 seconds/)
  expect(repairPad(bank[0]!,source)).toEqual({...bank[0],id:source.id})
  const short=repairPad(bank[0]!,{...source,length:400})
  expect(short.cycle).toBeUndefined()
  expect(short.keys).toEqual(bank[0]!.keys)
})

it('releases held and sustained sampler voices on disconnect and disarms every pedal',()=>{
  const {events,send,input}=instrument()
  send(0x90,0,30);send(0xb0,64,127);send(0x80,0,0)
  send(0x91,0,40);input.panic()
  expect(events.slice(2)).toEqual([['m0:0'],['m1:0']])
  send(0x90,0,52);send(0x80,0,0)
  expect(events.at(-1)).toEqual(['m0:0'])
})

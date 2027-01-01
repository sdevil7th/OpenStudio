import {expect,it} from 'vitest'
import {addTake,blank,TRACK_LIMIT} from '../session'
import {archiveAsync,unpack} from '../archive'
import {emptyBank,hits,sampleKey} from './padBank'
import {acceptRelink,planRelink} from './sampleRelink'

function fixture(){
  const doc=addTake(blank(),'original','Source',0,192)
  const c=doc.tracks[0].clips[0]
  const bank=emptyBank()
  bank[0]={id:'missing',loop:true,shift:1,gain:.8,cycle:{from:12,to:120},keys:{low:56,high:64,root:60,soft:1,hard:63}}
  bank[1]={id:'missing',loop:false,shift:-2,gain:.6,cycle:{from:12,to:200},keys:{low:56,high:64,root:60,soft:64,hard:127}}
  bank[8]={id:c.id,loop:false,shift:0,gain:1}
  const media=new Map([['original',[new Float32Array(192).fill(.05)]]])
  return {state:{doc:{...doc,pads:bank},media},pad:{bank,index:0},c}
}

it('repairs all missing references in an existing bank, preserving fitting and inactive loop markers until explicitly reset',()=>{
  const {state,pad,c}=fixture()
  const plan=planRelink(state,pad,c.id)
  expect(plan.numbers).toEqual([1,2])
  expect(plan.resets).toEqual([2])
  expect(()=>acceptRelink(plan,state,pad,false)).toThrow(/markers/)
  expect(()=>acceptRelink(plan,{...state},pad,true)).toThrow(/changed/)
  expect(()=>acceptRelink(plan,state,{...pad,index:1},true)).toThrow(/changed/)
  expect(()=>acceptRelink(plan,state,{...pad,bank:pad.bank.slice()},true)).toThrow(/changed/)
  const next=acceptRelink(plan,state,pad,true)
  expect(next.media).toBe(state.media)
  expect(next.doc.tracks).toBe(state.doc.tracks)
  expect(next.doc.pads![0]).toEqual({...pad.bank[0],id:c.id})
  expect(next.doc.pads![1]).toEqual({...pad.bank[1],id:c.id,cycle:undefined})
  expect(next.doc.pads![8]).toBe(pad.bank[8])
  expect(pad.bank[1]!.id).toBe('missing')
  expect(pad.bank[1]!.cycle).toEqual({from:12,to:200})
})

it('stages one muted imported source for a multi-velocity sample, retains the live original and other clip aliases through ZIP',async()=>{
  const {state,pad,c}=fixture()
  const alias={...c,id:'trimmed',start:192,offset:20,length:100}
  state.doc.tracks[0].clips.push(alias)
  for(const p of pad.bank.slice(0,2)) p!.id=c.id
  pad.bank[8]!.id=alias.id
  const plan=planRelink(state,pad,[new Float32Array(220).fill(.25)])
  const {doc,media}=acceptRelink(plan,state,pad,false)
  expect(doc.tracks).toHaveLength(2)
  expect(doc.tracks[0]).toBe(state.doc.tracks[0])
  expect(doc.tracks[1]).toMatchObject({muted:true,clips:[{id:plan.clip.id}]})
  expect(state.media.size).toBe(1)
  const seen=await unpack(await archiveAsync(doc,media))
  expect(seen.media.size).toBe(2)
  const saved=seen.doc.pads!
  expect(saved[8]).toEqual(pad.bank[8])
  expect(saved[1]!.cycle).toEqual(pad.bank[1]!.cycle)
  expect(sampleKey(saved,60,63)).toMatchObject({index:0,pad:{id:plan.clip.id,shift:1,loop:true}})
  expect(sampleKey(saved,60,64)).toMatchObject({index:1,pad:{id:plan.clip.id,shift:-2,loop:false}})
  const [hit]=await hits(seen,[saved[0]!],new AbortController().signal)
  expect(hit.sound[0][0]).toBeCloseTo(.2)
})

it('rejects overlong, unavailable, unchanged or desktop-only clips and never stages over project capacity',()=>{
  const {state,pad,c}=fixture()
  expect(()=>planRelink(state,pad,'gone')).toThrow(/available/)
  expect(()=>planRelink(state,{...pad,index:8},c.id)).toThrow(/different/)
  expect(()=>planRelink(state,pad,[new Float32Array(1440001)])).toThrow(/30 seconds/)
  state.doc.desktop={trackId:state.doc.tracks[0].id,version:1,projectHash:'f'.repeat(64)}
  expect(()=>planRelink(state,pad,c.id)).toThrow(/available/)
  state.doc.tracks=Array.from({length:TRACK_LIMIT},(_,i)=>({...state.doc.tracks[0],id:String(i),clips:[]}))
  delete state.doc.desktop
  expect(()=>planRelink(state,pad,[new Float32Array(192)])).toThrow(/32/)
  expect(state.doc.tracks).toHaveLength(TRACK_LIMIT)
})

import {it,expect,vi} from 'vitest'
import {macroKey,readPairs,editPairs,recallPair,writePairs} from './macroStorage'
import {initialChain} from './chain'
import {defaults} from './devices'
import {rackMacro} from './macro'
import {rackDefaults} from './rack'
import {readPreset,type Preset} from './preset'

function endpoints(){
  const rack={...rackDefaults,gate:{...defaults.gate},modulation:{...defaults.modulation}}
  const a:Preset={version:1,rack,chain:{...initialChain(rack),
    branch:{first:'eq',last:'room',wet:22},nested:{first:'compressor',last:'delay',wet:45}},
    amp:{hash:'a'.repeat(64),drive:2,trim:-8},cabinet:{hash:'b'.repeat(64),mix:90}}
  const b=structuredClone(a)
  b.rack.bass=6
  b.rack.time=395
  b.rack.gate!.attack=7.98
  b.rack.modulation!.rate=2.1
  b.amp!.trim=-12
  b.chain!.nested!.wet=76
  b.blend=70
  return {a,b}
}

it('links levels, devices and nested paths at control precision, and keeps immutable endpoints',()=>{
  const {a,b}=endpoints()
  const macro=rackMacro(a,b)
  expect(macro.changed).toHaveLength(7)
  expect(macro.at(0)).toEqual(a)
  expect(macro.at(100)).toEqual(b)
  b.rack.bass=-5
  const middle=macro.at(50)
  expect(middle.rack.bass).toBe(3)
  expect(middle.rack.time).toBe(340)
  expect(middle.rack.gate!.attack).toBe(4.49)
  expect(middle.amp!.trim).toBe(-10)
  expect(middle.chain!.nested!.wet).toBe(61)
  expect(middle.blend).toBe(85)
  for(let i=0;i<=100;i++)expect(readPreset(macro.at(i))).toBeDefined()
  expect(()=>macro.at(NaN)).toThrow()
  expect(()=>macro.at(-1)).toThrow()
})

it('prevents implicit file swaps, mode changes, graph edits or no-op pairs',()=>{
  const {a,b}=endpoints()
  expect(()=>rackMacro(a,a)).toThrow(/Adjust/)
  expect(()=>rackMacro(a,{...b,amp:{...b.amp!,hash:'c'.repeat(64)}})).toThrow(/same/)
  expect(()=>rackMacro(a,{...b,chain:{...b.chain!,bypassed:['eq']}})).toThrow(/same/)
  expect(()=>rackMacro(a,{...b,chain:{...b.chain!,nested:undefined}})).toThrow()
  b.rack.gate!.mode=1
  expect(()=>rackMacro(a,b)).toThrow(/same/)
})

function device(){
  const values=new Map<string,string>()
  return {
    getItem:(key:string)=>values.get(key)??null,
    setItem:(key:string,raw:string)=>{values.set(key,raw)},
  }
}

it('persists both endpoints and recalls at A without replacing linked files, modes or routes',()=>{
  const storage=device()
  const {a,b}=endpoints()
  const macro=rackMacro(a,b)
  editPairs(storage,readPairs(storage),'  Lead ',{action:'add',macro})
  const saved=readPairs(storage)
  expect(saved.names).toEqual(['Lead'])
  expect(JSON.parse(saved.raw!)).toEqual({version:1,entries:[{name:'Lead',a,b}]})
  const draft=macro.at(47)
  const loaded=recallPair(storage,saved,'lead',draft)
  expect(loaded.at(0)).toEqual(a)
  expect(loaded.at(100)).toEqual(b)
  expect(loaded.at(47)).toEqual(draft)
  const inputs:Preset[]=[
    {...a,amp:{...a.amp!,hash:'c'.repeat(64)}},
    {...a,cabinet:{...a.cabinet!,hash:'d'.repeat(64)}},
    {...a,chain:{...a.chain!,bypassed:['room']}},
    {...a,chain:{...a.chain!,order:a.chain!.order.slice().reverse()}},
    {...a,chain:{...a.chain!,nested:{...a.chain!.nested!,last:'room'}}},
    {...a,rack:{...a.rack,gate:{...a.rack.gate!,mode:1}}},
  ]
  const missing=structuredClone(a)
  delete missing.cabinet
  for(const other of [missing,...inputs])expect(()=>recallPair(storage,saved,'Lead',other)).toThrow()
  expect(readPairs(storage)).toEqual(saved)
})

it('rejects stale recalls and writes, permits confirmed replacement and removes only the named pair',()=>{
  const storage=device()
  const {a,b}=endpoints()
  const add={action:'add',macro:rackMacro(a,b)} as const
  const first=editPairs(storage,readPairs(storage),'One',add)
  expect(()=>editPairs(storage,first,' ＯＮＥ ',add)).toThrow(/exists/)
  const second=editPairs(storage,first,'Two',add)
  const replaced=editPairs(storage,second,'One',{action:'replace',macro:rackMacro(b,a)})
  expect(()=>recallPair(storage,second,'One',a)).toThrow(/changed/)
  expect(()=>editPairs(storage,second,'One',{action:'delete'})).toThrow(/changed/)
  expect(()=>editPairs(storage,first,'One',{...add,action:'replace'})).toThrow(/changed/)
  expect(recallPair(storage,replaced,'One',a).at(0)).toEqual(b)
  expect(recallPair(storage,replaced,'Two',a).at(0)).toEqual(a)
  expect(editPairs(storage,replaced,'One',{action:'delete'}).names).toEqual(['Two'])
})

it('does not overwrite damaged, oversized, duplicate, no-op or incompatible saved pairs',()=>{
  const storage=device()
  const {a,b}=endpoints()
  const add={action:'add',macro:rackMacro(a,b)} as const
  const empty=readPairs(storage)
  const entry={name:'One',a,b}
  for(const name of [' ','x'.repeat(65),'a\nb','name\u202e','\u200b','\u200e','\u061c','\ufe0f\u200d'])expect(()=>editPairs(storage,empty,name,add)).toThrow()
  const entries=Array.from({length:32},(_,i)=>({...entry,name:String(i)}))
  storage.setItem(macroKey,JSON.stringify({version:1,entries}))
  const full=readPairs(storage)
  expect(()=>editPairs(storage,full,'More',add)).toThrow(/32/)
  const incompatible={...b,chain:{...b.chain!,bypassed:['eq']}}
  for(const raw of ['[',' '.repeat(131073),JSON.stringify({version:2,entries:[]}),
    ...[[entry,{...entry,name:'one'}],[{...entry,b:a}],[{...entry,b:incompatible}],
      [{...entry,a:{...a,path:'secret.wav'}}],[{...entry,bytes:'unexpected'}],
      [{...entry,b:{...b,blend:-1}}],[...entries,entry]].map(entries=>JSON.stringify({version:1,entries}))]){
    storage.setItem(macroKey,raw)
    expect(()=>readPairs(storage)).toThrow(/Cannot read/)
    expect(()=>editPairs(storage,full,'0',{action:'delete'})).toThrow(/changed/)
    expect(storage.getItem(macroKey)).toBe(raw)
  }
})

it('refuses concurrent writers and compares the snapshot inside the lock',async()=>{
  const storage=device()
  const {a,b}=endpoints()
  const add={action:'add',macro:rackMacro(a,b)} as const
  const expected=readPairs(storage)
  const request=vi.fn()
  try{
    vi.stubGlobal('localStorage',storage)
    vi.stubGlobal('navigator',{locks:{request}})
    request.mockImplementationOnce((_key,_opts,run)=>run(null))
    await expect(writePairs(expected,'One',add)).rejects.toThrow(/Another editor/)
    expect(readPairs(storage)).toEqual(expected)
    request.mockImplementationOnce((_key,_opts,run)=>{
      editPairs(storage,expected,'Other',add)
      return run({})
    })
    await expect(writePairs(expected,'One',add)).rejects.toThrow(/changed/)
    expect(readPairs(storage).names).toEqual(['Other'])
  }finally{vi.unstubAllGlobals()}
})

it('assigns a previously static control, reverses controls independently and holds the current value without moving other targets',()=>{
  const {a,b}=endpoints()
  const source=rackMacro(a,b)
  const assigned=source.assign('rack.bass',12,-12,2).assign('cabinet.mix',10,90,.5).assign('nested.wet',100,0,1)
  expect(assigned.at(50).rack.bass).toBe(6)
  expect(assigned.at(50).cabinet!.mix).toBe(67)
  expect(assigned.at(50).chain!.nested!.wet).toBe(50)
  expect(assigned.at(50).amp!.trim).toBe(source.at(50).amp!.trim)
  expect(assigned.at(0).cabinet!.mix).toBe(10)
  expect(assigned.at(100).rack.bass).toBe(-12)
  expect(assigned.changed).toHaveLength(source.changed.length+1)
  const held=assigned.hold('rack.bass',50)
  expect(held.at(50)).toEqual(assigned.at(50))
  expect(held.at(0).rack.bass).toBe(6)
  expect(held.at(100).rack.bass).toBe(6)
  expect(held.curves).toEqual({'cabinet.mix':.5})
  expect(held.changed).not.toContain('100 Hz')
  expect(assigned.curves).toEqual({'rack.bass':2,'cabinet.mix':.5})
  expect(source.at(0)).toEqual(a)
  expect(source.at(100)).toEqual(b)
  for(let i=0;i<=100;i++)expect(readPreset(held.at(i))).toBeDefined()
})

it('rejects assignment to graph, file, mode, missing, unsafe, unseen and off-step controls',()=>{
  const {a,b}=endpoints()
  const macro=rackMacro(a,b)
  const ids=macro.targets.map(t=>t.id)
  expect(new Set(ids).size).toBe(ids.length)
  for(const id of ['gate.mode','gate.detector','modulation.voices','modulation.shape','amp.hash','cabinet.hash',
    'chain.order','branch.first','limiter.threshold','saturator.type','__proto__','constructor']){
    expect(ids).not.toContain(id)
    expect(()=>macro.assign(id,0,1,1)).toThrow(/continuous/)
  }
  for(const bad of [0,NaN,4.001,-1,Infinity])expect(()=>macro.assign('rack.bass',0,1,bad)).toThrow(/curve/)
  for(const bad of [NaN,1.2,-13,13,Infinity])expect(()=>macro.assign('rack.bass',0,bad,1)).toThrow(/steps/)
  expect(()=>macro.assign('gate.attack',.015,.8,1)).toThrow(/steps/)
  const basic=rackMacro({version:1,rack:rackDefaults},{version:1,rack:{...rackDefaults,bass:1}})
  expect(()=>basic.hold('rack.bass',50)).toThrow(/one linked/)
  const next=basic.assign('rack.time',40,800,4)
  expect(next.at(50).rack.time).toBe(90)
  expect(basic.changed).toHaveLength(1)
})

it('round-trips curves with mixed legacy pairs, rejects damaged targets, and returns to linear storage after deleting the curved pair',()=>{
  const {a,b}=endpoints()
  const storage=device()
  const base=rackMacro(a,b)
  const linear=editPairs(storage,readPairs(storage),'Linear',{action:'add',macro:base})
  expect(JSON.parse(linear.raw!).version).toBe(1)
  const shaped=base.assign('gate.attack',.07,7.98,2.5).assign('blend',100,0,.25)
  const both=editPairs(storage,linear,'Shaped',{action:'add',macro:shaped})
  expect(JSON.parse(both.raw!).version).toBe(2)
  const recalled=recallPair(storage,readPairs(storage),'Shaped',a)
  expect(recalled.curves).toEqual(shaped.curves)
  expect(recalled.at(37)).toEqual(shaped.at(37))
  expect(recallPair(storage,both,'Linear',a).at(37)).toEqual(base.at(37))
  for(const curves of [42,'x',[2],null,{}, {blend:1},{blend:0},{blend:5},{blend:'1.5'},
    {'rack.output':2},{'gate.mode':2},{'other':3},{'amp.hash':3},{'branch.wet':2}]){
    const parsed=JSON.parse(both.raw!)
    parsed.entries[1].curves=curves
    storage.setItem(macroKey,JSON.stringify(parsed))
    expect(()=>readPairs(storage)).toThrow(/Cannot read/)
    expect(()=>editPairs(storage,both,'Shaped',{action:'delete'})).toThrow(/changed/)
  }
  storage.setItem(macroKey,both.raw!)
  expect(editPairs(storage,both,'Shaped',{action:'delete'})).toEqual(linear)
})

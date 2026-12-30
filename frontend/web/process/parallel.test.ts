import { expect, it, vi } from 'vitest'
import { defaultChain, initialChain, isDefault, moveInsert, parallel, enabledInsert, setBypass,
  setDevice, visibleInserts, withoutNested, resetOrder, type Branch } from './chain'
import { defaults } from './devices'
import { archiveAsync, editableArchive, desktopArrangement, openSession, unpack } from '../archive'
import { addTake, blank, readFrames, RATE } from '../session'
import { drySound, printRack, restoreDry } from './editable'
import { readPreset } from './preset'
import { processRack, rackDefaults } from './rack'

const section: Branch = { first:'compressor', last:'output', wet:25 }

it('rejects unknown, missing, hidden, reversed and malformed parallel boundaries on import', () => {
  const preset = { version:1, rack:rackDefaults, chain:parallel(defaultChain,section) }
  expect(readPreset(JSON.parse(JSON.stringify(preset)))).toEqual(preset)
  expect(isDefault(preset.chain)).toBe(false)
  expect(parallel(preset.chain)).toEqual(defaultChain)
  for (const branch of [
    null, [], 1, { ...section, first:'unknown' }, { ...section, first:'amp' }, { ...section, last:'cabinet' },
    { ...section, last:'eq' }, { ...section, last:'limiter' }, { ...section, url:'a' },
    ...[-1, 3.4, 101, NaN, '50'].map(wet => ({ ...section, wet })),
  ]) expect(() => readPreset({ ...preset, chain:{...defaultChain, branch} })).toThrow()
})

it('moves endpoint identities, narrows on removal and retires an empty range', () => {
  const rack = { ...rackDefaults, ...defaults }
  const chain = parallel(initialChain(rack), { first:'saturator', last:'compressor', wet:30 })
  const moved = moveInsert(chain, 'compressor', -1, visibleInserts(chain,false,false))
  expect(moved.branch).toEqual({ first:'compressor', last:'saturator', wet:30 })
  const narrower = setDevice(rack, moved, 'saturator', false)
  expect(narrower.chain.branch).toEqual({ first:'compressor', last:'compressor', wet:30 })
  const only = parallel(initialChain(rack), { first:'modulation', last:'modulation', wet:18 })
  expect(setDevice(rack, only, 'modulation', false).chain.branch).toBeUndefined()
})

it('aligns both ends of stereo impulses through lookahead and applies downstream gain exactly once', () => {
  const rack = { ...rackDefaults, limiter:{ ...defaults.limiter, lookahead:8 }, output:-6 }
  const initial = initialChain(rack)
  const order = moveInsert(initial, 'limiter', -1, visibleInserts(initial,false,false))
  const dry = [Float32Array.from({length:1024}, (_,i) => i === 0 || i === 1023 ? 1 : 0)]
  dry.push(dry[0].map(sample => sample * -.5))
  const wet = dry.map(c => c.slice())
  processRack(wet,rack,order)
  for (const mix of [0, 25, 100]) {
    const printed = dry.map(c => c.slice())
    const branch = { ...section, last:'limiter' as const, wet:mix }
    processRack(printed,rack,parallel(order,branch))
    for (const ch of [0,1]) {
      expect(printed[ch].slice(1,-1).every(n=>n===0)).toBe(true)
      for (const i of [0,1023]) {
        const through = dry[ch][i] * 10 ** (-6 / 20)
        expect(printed[ch][i]).toBeCloseTo(through + mix / 100 * (wet[ch][i] - through), 6)
      }
    }
  }
})

it('blends despite bypassed endpoints and skips a completely dry branch', () => {
  const rack = { ...rackDefaults, ...defaults }
  const signal = [new Float32Array([.75])]
  const cab = vi.fn(()=>{ signal[0][0] *= .6 })
  const boundaries = { first:'gate', last:'eq', wet:50 } as const
  const bypass = { order:initialChain(rack).order, bypassed:initialChain(rack).order.filter(k => k !== 'cabinet') }
  processRack(signal,rack,parallel(bypass,boundaries),{cabinet:cab})
  expect(signal[0][0]).toBeCloseTo(.6)
  processRack(signal,rack,parallel(bypass,{ ...boundaries, wet:0 }),{cabinet:cab})
  processRack(signal,rack,parallel(setBypass(bypass,'cabinet',true),boundaries),{cabinet:cab})
  const zero = parallel(bypass,{ ...boundaries, wet:0 })
  expect(enabledInsert(zero,'cabinet')).toBe(false)
  expect(enabledInsert(parallel(zero), 'cabinet')).toBe(true)
  expect(enabledInsert(setBypass(zero, 'output', false), 'output')).toBe(true)
  expect(cab).toHaveBeenCalledTimes(1)
})

it('rejects crossing, orphan, inverted, implicit, recursive and unbounded inner paths before running a stage',()=>{
  const inside:Branch={first:'delay',last:'room',wet:60}
  const chain=parallel(defaultChain,section,inside)
  const preset={version:1,rack:rackDefaults,chain}
  expect(readPreset(structuredClone(preset))).toEqual(preset)
  for(const nested of [null,{},[],{...inside,first:'eq'},{...inside,last:'amp'},{...inside,last:'compressor'},
    {...inside,wet:1.5},{...inside,wet:Infinity},{...inside,wet:101},{...inside,nested:inside}])
    expect(()=>readPreset({...preset,chain:{...chain,nested}})).toThrow()
  expect(()=>readPreset({...preset,chain:{...defaultChain,nested:inside}})).toThrow()
  const amp=vi.fn()
  const stereo=[new Float32Array(RATE*60+1),new Float32Array(RATE*60+1)]
  expect(()=>processRack(stereo,rackDefaults,chain,{amp})).toThrow(/one minute/)
  expect(amp).not.toHaveBeenCalled()
})

it('protects nested endpoints on moves and reset, and only removes an empty inner range on device removal',()=>{
  const rack={...rackDefaults,...defaults}
  const initial=initialChain(rack)
  const chain=parallel(initial,section,{first:'modulation',last:'delay',wet:67})
  const visible=visibleInserts(chain,false,false)
  expect(moveInsert(chain,'modulation',-1,visible)).toBe(chain)
  const moved=moveInsert(chain,'modulation',1,visible)
  expect(moved.nested).toEqual({first:'delay',last:'modulation',wet:67})
  expect(resetOrder(moved,initial)).toEqual(chain)
  expect(withoutNested(chain)).toEqual(parallel(initial,section))
  const narrower=setDevice(rack,chain,'modulation',false)
  expect(narrower.chain.nested).toEqual({first:'delay',last:'delay',wet:67})
  const single=parallel(initial,section,{first:'modulation',last:'modulation',wet:0})
  expect(setDevice(rack,single,'modulation',false).chain.nested).toBeUndefined()
  const reordered=moveInsert(defaultChain,'eq',1,visibleInserts(defaultChain,false,false))
  const cannotReset=parallel(reordered,section,{first:'eq',last:'eq',wet:50})
  expect(resetOrder(cannotReset,defaultChain)).toBe(cannotReset)
})

it('aligns both wet paths through limiter lookahead and applies downstream trim once, including shared ends',()=>{
  const rack={...rackDefaults,limiter:{...defaults.limiter,lookahead:8},output:-6}
  const initial=initialChain(rack)
  const order=moveInsert(initial,'limiter',-1,visibleInserts(initial,false,false))
  const voice=Float32Array.from({length:1024},(_,i)=>i===0||i===1023 ? 1 : 0)
  const dry=[voice,voice.map(x=>-.5*x)]
  const wet=dry.map(p=>p.slice())
  processRack(wet,rack,order)
  const output=dry.map(p=>p.slice())
  const branch={...section,last:'limiter'} as const
  processRack(output,rack,parallel(order,branch,{first:'limiter',last:'limiter',wet:80}))
  for(const ch of [0,1]) {
    expect(output[ch].slice(1,-1).every(x=>x===0)).toBe(true)
    for(const i of [0,1023]) {
      const gain=dry[ch][i]*10**(-6/20)
      expect(output[ch][i]).toBeCloseTo(gain+.25*.8*(wet[ch][i]-gain),6)
    }
  }
})

it('zero wet on either path skips file processing and keeps the next stage audible exactly once',()=>{
  const data=Float32Array.of(.25)
  const rack={...rackDefaults,output:-6}
  const amp=vi.fn(()=>{data[0]*=2}),cabinet=vi.fn(()=>{data[0]+=.25})
  const order={order:['eq','amp','compressor','cabinet','room','delay','output'],bypassed:[]} as const
  for(const [outer,inner,expected] of [[0,50,.25],[50,0,.375],[50,80,.475]]) {
    amp.mockClear()
    cabinet.mockClear()
    data[0]=.25
    const chain=parallel(order,{first:'eq',last:'delay',wet:outer},{first:'compressor',last:'room',wet:inner})
    expect(enabledInsert(chain,'cabinet')).toBe(!!(outer&&inner))
    processRack([data],rack,chain,{amp,cabinet})
    expect(amp).toHaveBeenCalledTimes(Number(!!outer))
    expect(cabinet).toHaveBeenCalledTimes(Number(!!(outer&&inner)))
    expect(data[0]).toBeCloseTo(expected*10**(-6/20),6)
  }
})

it('retains edits and dry sources in both project ZIPs and hands the print alone to desktop arrangement',async()=>{
  const dry=Float32Array.from({length:320},(_,i)=>i%2 ? .125 : -.25)
  const doc=addTake(blank(),'source','Bass',123,dry.length)
  const state={doc,media:new Map([['source',[dry]]])}
  const preset={version:1 as const,rack:{...rackDefaults,output:-12},
    chain:parallel(defaultChain,section,{first:'output',last:'output',wet:40})}
  const wet=[dry.slice()]
  processRack(wet,preset.rack,preset.chain)
  const print=printRack(state,doc.tracks[0].clips[0],wet,preset)
  for(const archive of [archiveAsync,editableArchive]) {
    const opened=await unpack(await archive(print.doc,print.media))
    const clip=opened.doc.tracks[0].clips[0]
    expect(clip.processing?.preset).toEqual(preset)
    const original=await drySound(opened,clip)
    expect(original[0]).toEqual(dry)
    processRack(original,preset.rack,clip.processing!.preset.chain)
    expect(original).toEqual(wet)
    expect(restoreDry(opened,clip).doc.tracks[0].clips[0]).toEqual(doc.tracks[0].clips[0])
  }
  const desktop=await openSession(await desktopArrangement(print.doc,print.media))
  const clip=desktop.doc.tracks[0].clips[0]
  expect(clip.start).toBe(123)
  expect(clip.processing).toBeUndefined()
  expect(await readFrames(desktop.media.get(clip.asset)!,0,clip.length)).toEqual(wet)
})

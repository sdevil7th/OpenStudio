import { describe, expect, it } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { RATE, addTake, blank } from '../session'
import { defaultChain, initialChain, moveInsert, setBypass, setDevice, visibleInserts } from './chain'
import { defaults, devices, type Devices } from './devices'
import { expansion, gate, limit } from './dynamics'
import { modulate, saturate } from './colour'
import { drySound, printRack, restoreDry } from './editable'
import { editRacks, readRacks } from './library'
import { readPreset } from './preset'
import { processRack, rackDefaults, type Rack } from './rack'

const all: Rack = { ...rackDefaults,...defaults }
const wave = (length = RATE) => Float32Array.from({length}, (_,i) => .34 * Math.sin(2 * Math.PI * i * 877 / RATE))
const db = (d: number) => 10 ** (d / 20)

describe('Optional clip processors', () => {
  it('retains the original seven-slot data and removes only the requested insert and its bypass state', () => {
    const rack: Rack = rackDefaults
    const chain = setBypass(defaultChain,'amp',true)
    const old = {version:1,rack,chain}
    expect(JSON.stringify(readPreset(old))).toBe(JSON.stringify(old))
    let state = {rack,chain}
    for (const device of devices) state = setDevice(state.rack,state.chain,device,true)
    expect(state.rack).toEqual(all)
    expect(state.chain.order).toEqual(['gate','amp','cabinet','eq','saturator','compressor','modulation','delay','room','output','limiter'])
    expect(state.chain.bypassed).toEqual(['amp'])
    for (const device of devices)
      state = setDevice(state.rack,setBypass(state.chain,device,true),device,false)
    expect(state).toEqual({rack,chain})
    expect(rackDefaults).toEqual(rack)
  })

  it('rejects invalid controls, unsupported modes, stray slots, missing settings and hidden bypass IDs', () => {
    const test = (rack:unknown, chain:unknown = initialChain(all)) =>
      expect(() => readPreset({version:1,rack,chain})).toThrow()
    for (const device of devices) {
      for (const value of [true,null,[],{},undefined,{...all[device],url:'https://invalid'}])
        test({...all,[device]:value})
      test({...all,[device]:undefined})
      for (const field in all[device]) for (const value of [NaN,Infinity,100000,'1',true])
        test({...all,[device]:{...all[device],[field]:value}})
    }
    test({...all, gate:{...defaults.gate,mode:.5}})
    test({...all, modulation:{...defaults.modulation,voices:1.5}})
    test({...all, saturator:{...defaults.saturator,type:4}})
    test({...all, limiter:{...defaults.limiter,lookahead:-1}})
    test(all,defaultChain)
    test(rackDefaults)
    test(rackDefaults,{...defaultChain,bypassed:['gate']})
  })

  it('prints, stores and restores ordered FX, bypass state and unmodified dry source through a real ZIP', async () => {
    const chain = initialChain(all)
    const changed = moveInsert(setBypass(chain,'gate',true),'saturator',1,visibleInserts(chain,false,false))
    const preset = readPreset({version:1,rack:all,chain:changed})
    const source = wave(2048), copy = source.slice()
    processRack([copy],all,changed)
    const doc = addTake(blank(),'take','Guitar',7,source.length)
    const state = {doc,media:new Map([['take',[source]]])}
    const printed = printRack(state,doc.tracks[0].clips[0],[copy],preset)
    const loaded = await unpack(await archiveAsync(printed.doc,printed.media))
    const clip = loaded.doc.tracks[0].clips[0]
    expect(clip.processing?.preset).toEqual(preset)
    expect((await drySound(loaded,clip))[0]).toEqual(source)
    expect(restoreDry(loaded,clip).doc).toEqual(doc)
    const storage = new Map<string,string>()
    const device = {getItem:(k:string)=>storage.get(k) ?? null,setItem:(k:string,v:string)=>storage.set(k,v)}
    editRacks(device,readRacks(device),'add','Pedal',preset)
    expect(readRacks(device).entries[0].preset).toEqual(preset)
  })

  it('bypasses the optional chain exactly and honors the limiter position', () => {
    const x = wave(323), y = x.slice()
    const chain = initialChain(all)
    expect(processRack([y],all,{...chain,bypassed:devices})).toBeUndefined()
    expect(y).toEqual(x)
    const rack = {...rackDefaults,output:12,limiter:{...defaults.limiter,threshold:-3,ceiling:-3}}
    const z = x.slice()
    const normal = initialChain(rack)
    const flipped = moveInsert(normal,'limiter',-1,visibleInserts(normal,false,false))
    expect(processRack([y],rack)).toBeGreaterThan(4)
    expect(processRack([z],rack,flipped)).toBe(0)
    expect(Math.max(...y)).toBeCloseTo(db(-3))
    expect(Math.max(...z)).toBeGreaterThan(1)
  })
})

describe('Gate and downward expansion', () => {
  it('links peak or RMS detection across anti-phase channels and opens from either side', () => {
    for (const detector of [0,1]) {
      const a = new Float32Array(RATE).fill(.001), b = a.slice()
      a.fill(.25,0,12000)
      b.fill(-.25,0,24000)
      gate([a,b],{...defaults.gate,detector,threshold:-20,range:-40,hold:10,release:5})
      expect(a[10000]).toBeCloseTo(.25,6)
      expect(a[10000]).toBe(-b[10000])
      expect(a[20000]).toBeCloseTo(.001,7)
      expect(a[47000]).toBeCloseTo(.00001,8)
    }
  })

  it('holds before closing, uses separate opening and closing thresholds and filters the key alone', () => {
    const a = new Float32Array(RATE).fill(.08)
    a.fill(.2,2000,3000)
    a.fill(.01,11000)
    gate([a],{...defaults.gate,threshold:-20,hysteresis:6,hold:50,release:5})
    expect(a[1000]).toBeLessThan(.0001)
    expect(a[10000]).toBeCloseTo(.08,6)
    expect(a[13000]).toBeCloseTo(.01,6)
    expect(a[20000]).toBeLessThan(.0001)
    const dc = new Float32Array(RATE).fill(.4)
    gate([dc],{...defaults.gate,lowCut:1000,release:5,range:-20})
    expect(dc[45000]).toBeCloseTo(.04,6)
  })

  it('matches expansion gain at knee boundaries and limits the maximum attenuation', () => {
    expect(expansion(-90,2,6,-30)).toBeCloseTo(db(-30),9)
    expect(expansion(-3,2,6,-30)).toBeCloseTo(db(-3),9)
    expect(expansion(0,2,6,-30)).toBeCloseTo(db(-.75),9)
    expect(expansion(3,2,6,-30)).toBe(1)
    const dc = new Float32Array(RATE).fill(.01)
    gate([dc],{...defaults.gate,mode:1,ratio:2,knee:0,threshold:-20})
    expect(dc[40000]).toBeCloseTo(.001,7)
  })
})

describe('Time-aligned sample-peak limiter', () => {
  it('agrees with direct lookahead including full windows and both endpoints', () => {
    for (const lookahead of [0,.1,1.7,20]) {
      const opts = {...defaults.limiter,threshold:-7,ceiling:-2,lookahead}
      const n = Math.round(lookahead * RATE / 1000), decay = Math.exp(-1000 / (opts.release * RATE))
      const x = wave(3001).map((v,i) => v * (i%13))
      x[0] = 1
      x[x.length-1] = -6
      const a = x.slice(), b = x.map(v=>-.5*v)
      limit([a,b],opts)
      let reduction = 0, maximumError = 0
      for (let i = 0; i < x.length; i++) {
        reduction *= decay
        for (let j = i; j <= i+n && j < x.length; j++)
          reduction = Math.max(reduction, 1 - db(opts.threshold)/Math.abs(x[j]) - (j-i)/(n+1))
        const expected = x[i] * (1-reduction) * db(opts.ceiling-opts.threshold)
        maximumError = Math.max(maximumError, Math.abs(a[i]-expected))
      }
      expect(maximumError).toBeLessThan(1e-7)
      expect(a.every((v,i) => Math.abs(v) <= db(-2) + 1e-7 && b[i] === -.5*v)).toBe(true)
    }
  })

  it('uses either channel and handles clips shorter than the lookahead with no added delay', () => {
    const a = Float32Array.of(0,.02,.02), b = Float32Array.of(0,.01,1)
    const reduction = limit([a,b],{...defaults.limiter,threshold:-12,ceiling:-1})
    expect(reduction).toBeCloseTo(12,7)
    expect(a[0]).toBe(0)
    expect(b[2]).toBeCloseTo(db(-1),6)
    expect(a[1]).toBeCloseTo(.02 * db(-1),3)
  })
})

describe('Modulation and saturation', () => {
  it('places centered chorus and flanger delays at their exact sample times', () => {
    for (const mode of [0,1]) {
      const impulse = new Float32Array(1024)
      impulse[0] = 1
      modulate([impulse],{...defaults.modulation,mode,depth:0,mix:100})
      expect(impulse.findIndex(v=>v!==0)).toBe(mode ? 132 : 648)
      expect(impulse.reduce((s,x)=>s+x,0)).toBe(1)
    }
  })

  it('preserves channel separation, changes phase with spread and stays bounded at extremes', () => {
    for (const mode of [0,1,2]) for (const shape of [0,1]) for (const feedback of [-85,85]) {
      const settings = {...defaults.modulation,mode,shape,feedback,rate:20,depth:100,voices:6,spread:0}
      const a = wave(5500), b = a.map(v=>-v)
      modulate([a,b],settings)
      expect(a.every((v,i)=>Math.abs(v)<100 && v===-b[i])).toBe(true)
      const c = wave(5500), d = c.slice()
      modulate([c,d],{...defaults.modulation,mode,shape,spread:100})
      expect(c.some((v,i)=>v!==d[i])).toBe(true)
    }
  })

  it('uses aligned 2x saturation with four different finite transfer functions and no DC on silence', () => {
    const levels = new Set<number>()
    for (const type of [0,1,2,3]) {
      const a = new Float32Array(1700)
      a[203] = .7
      saturate(a,{...defaults.saturator,type,drive:16})
      expect(a.every(Number.isFinite)).toBe(true)
      expect(a[180]).toBe(0)
      expect(a[305]).toBe(0)
      expect(a.findIndex(x=>Math.abs(x)>1e-4)).toBeGreaterThan(190)
      levels.add(a[203])
      const b = new Float32Array(80).fill(.1)
      saturate(b,{...defaults.saturator,type,drive:12})
      expect(b[30]).toBe(b[40])
    }
    expect(levels.size).toBe(4)
  })

  it('preserves exact zero-mix input for all parallel inserts', () => {
    const dry = wave(203)
    const optional: Devices = {
      gate:{...defaults.gate,mix:0},saturator:{...defaults.saturator,mix:0},modulation:{...defaults.modulation,mix:0},
    }
    const copy = dry.slice()
    processRack([copy],{...rackDefaults,...optional})
    expect(copy).toEqual(dry)
  })
})

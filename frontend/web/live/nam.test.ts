import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { amplify } from '../process/nam'
import { LiveNam, QUANTUM } from './nam'
import { PERIOD_MS, BLOCKS, assess, benchmark, sustainedReport, timingMessage, verifiedTiming, windows } from './namBench'
import { checkNam, previewNam } from './namCheck'

const module = new WebAssembly.Module(readFileSync(new URL('../process/nam-a1.wasm', import.meta.url)))
const weights = Float32Array.from({ length: 13802 }, (_, i) => Math.sin(i * 9) * .09)
const setup = { module, weights }
const tone = () => Float32Array.from({ length: QUANTUM }, (_, i) => (i % 17 - 8) / 64)

describe('A1 monitoring', () => {
  it('matches the offline reactor sample by sample after priming and after a transport reset', () => {
    const input = tone(), output = new Float32Array(QUANTUM)
    const reference = new Float32Array(QUANTUM * 7)
    for (let i = 1; i <= 6; ++i) reference.set(input, i * QUANTUM)
    amplify(module, [reference], weights, 0, 0, () => {})
    expect(reference.some(x => Math.abs(x) > .00001)).toBe(true)
    for (let take = 0; take < 2; ++take) {
      const live = new LiveNam(structuredClone(setup))
      for (let i = 1; i <= 6; ++i) {
        expect(live.process(input, output, QUANTUM)).toBe(true)
        expect(output).toEqual(reference.slice(i * QUANTUM, (i + 1) * QUANTUM))
      }
    }
    expect(input).toEqual(tone())
  })

  it('silences and latches faults without mutating the recording', () => {
    for (const n of [0, 127, 129, Infinity, NaN]) {
      const live = new LiveNam(setup), input = tone(), output = tone()
      expect(live.process(input, output, n)).toBe(false)
      expect(output.every(x => x === 0)).toBe(true)
      expect(live.process(input, output, QUANTUM)).toBe(false)
      expect(input).toEqual(tone())
    }
    const input = tone(), output = tone()
    expect(new LiveNam(setup).process(input, input.subarray(), QUANTUM)).toBe(false)
    expect(input).toEqual(tone())
    expect(new LiveNam(setup).process(input.subarray(1), output, QUANTUM)).toBe(false)
    expect(new LiveNam(setup).process(input, output.subarray(1), QUANTUM)).toBe(false)
    input[42] = NaN
    expect(new LiveNam(setup).process(input, output, QUANTUM)).toBe(false)
    expect(output.every(x => x === 0)).toBe(true)
    expect(input[42]).toBeNaN()
  })

  it('rejects wrong-sized, nonfinite and unsafe capture data', () => {
    expect(() => new LiveNam({ module, weights: weights.subarray(1) })).toThrow()
    expect(() => new LiveNam({ module, weights: weights.slice().fill(Infinity) })).toThrow()
    const unsafe = weights.slice()
    unsafe[unsafe.length - 1] = unsafe[unsafe.length - 2] = 64
    const output = tone()
    expect(new LiveNam({ module, weights: unsafe }).process(tone(), output, QUANTUM)).toBe(false)
    expect(output.every(x => x === 0)).toBe(true)
  })

  it('requires reliable timing and headroom even for the worst single block', () => {
    const times = () => new Float64Array(BLOCKS).fill(.25)
    expect(assess(times()).allowed).toBe(true)
    expect(assess(times().fill(.45 * PERIOD_MS + .001)).allowed).toBe(false)
    expect(assess(times().fill(.6 * PERIOD_MS, 0, 21)).allowed).toBe(false)
    expect(assess(times().fill(.85 * PERIOD_MS, 0, 1)).allowed).toBe(false)
    expect(assess(times().fill(PERIOD_MS, 0, 1)).allowed).toBe(false)
    expect(assess(times().fill(0, 0, 1)).allowed).toBe(false)
    expect(() => assess(times().subarray(1))).toThrow()
    for (const bad of [-1, Infinity, NaN]) expect(() => assess(times().fill(bad, 0, 1))).toThrow()
  })

  it('refuses a single overloaded or coarsely timed window in the sustained gate',()=>{
    const times=new Float64Array(BLOCKS*windows).fill(.25)
    expect(sustainedReport(times).allowed).toBe(true)
    const peak=PERIOD_MS*.65
    times.fill(peak,BLOCKS*2,BLOCKS*2+21)
    expect(sustainedReport(times)).toMatchObject({allowed:false,p99Ms:peak,maxMs:peak})
    times.fill(.25)
    times[times.length-1]=0
    expect(sustainedReport(times).allowed).toBe(false)
    expect(()=>sustainedReport(times.subarray(1))).toThrow(/Incomplete/)
  })

  it('refuses invalid and already cancelled inputs before starting a worker', async () => {
    const file = new File(['{}'], 'bad.txt')
    await expect(checkNam(file)).rejects.toThrow('.nam')
    await expect(checkNam(file, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('live window admission',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
  it('keeps all four qualifying measurements, stops at the first poor window and vetoes a silent later one',()=>{
    let t=0,n=0,slow=false,quiet=false
    vi.spyOn(performance,'now').mockImplementation(()=>t)
    vi.spyOn(LiveNam.prototype,'process').mockImplementation((input,out)=>{
      const second=++n>192+BLOCKS
      t+=slow&&second?PERIOD_MS:.25
      if(quiet&&second)out.fill(0)
      else out.set(input)
      return true
    })
    const full=benchmark(setup,true)
    expect(verifiedTiming(full,true)).toBe(true)
    expect(full.reports.map(w=>w.allowed)).toEqual([true,true,true,true])
    expect(verifiedTiming(full,false)).toBe(false)
    n=0
    slow=true
    const halted=benchmark(setup,true)
    expect(halted.blocks).toBe(BLOCKS*2)
    expect(verifiedTiming(halted,true)).toBe(true)
    expect(halted.reports.map(w=>w.allowed)).toEqual([true,false])
    n=0
    slow=false
    quiet=true
    expect(()=>benchmark(setup,true)).toThrow('no signal')
    expect(n).toBe(192+2*BLOCKS)
  })

  it('rechecks all worker windows, chain identity and setup before allowing monitoring',async()=>{
    const file=new File(['{}'],'session.nam')
    const sample=assess(new Float64Array(BLOCKS).fill(.25))
    const reports=Array.from({length:windows},()=>sample)
    const result={...sample,name:file.name,blocks:BLOCKS*windows,reactorBytes:65536,sustained:true,reports,setup}
    let response:unknown=result
    vi.stubGlobal('Worker',class{
      onmessage!: (message:object)=>void
      terminate(){}
      postMessage(){this.onmessage({data:response})}
    })
    const check=()=>checkNam(file,undefined,undefined,true)
    await expect(check()).resolves.toMatchObject({allowed:true,blocks:8192})
    for(const change of [
      {blocks:BLOCKS}, {name:'other.nam'}, {sustained:false}, {reports:[]}, {reactorBytes:0},
      {reports:[sample,sample,sample]}, {setup:{module,weights:new Float32Array(70)}},
      {setup:{...setup,cabinet:Float32Array.of(1)}}, {setup:{...setup,weights:weights.slice().fill(Infinity)}},
      {reports:[sample,sample,sample,{...sample,meanMs:.6}]},
      {reports:[{...sample,minMs:0},...reports.slice(1)]},
      {reports:[sample,{...sample,maxMs:PERIOD_MS},sample,sample]},
      {reports:[sample,{...sample,p99Ms:NaN},sample,sample]},
      {reports:[sample,{...sample,allowed:false},sample,sample]},
    ]){
      response={...result,...change}
      await expect(check()).rejects.toThrow('verify')
    }
    response=null
    await expect(check()).rejects.toThrow('verify')
  })
})

describe('NAM admission and preview lifetime',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})

  it('retires slow reads and stale replies before a delayed timer can accept an otherwise valid rig',async()=>{
    const row=assess(new Float64Array(BLOCKS).fill(.25))
    const file=new File(['{}'],'local.nam')
    const reply={...row,name:file.name,reports:[row],reactorBytes:65536,sustained:false,setup}
    let wall=100000,monotonic=1,late=false
    vi.spyOn(Date,'now').mockImplementation(()=>wall)
    vi.spyOn(performance,'now').mockImplementation(()=>monotonic)
    const sent=vi.fn(),terminate=vi.fn()
    vi.stubGlobal('Worker',class{
      onmessage!:(event:object)=>void
      terminate=terminate
      postMessage(){
        sent()
        if(late)monotonic+=30000
        this.onmessage({data:reply})
      }
    })
    const bytes=await file.arrayBuffer()
    vi.spyOn(file,'arrayBuffer')
      .mockImplementationOnce(async()=>{wall+=30000;return bytes})
      .mockImplementationOnce(async()=>bytes.slice(0,-1))
    await expect(checkNam(file)).rejects.toThrow(/too long/)
    await expect(checkNam(file)).rejects.toThrow(/file changed/)
    expect(sent).not.toHaveBeenCalled()
    late=true
    await expect(checkNam(file)).rejects.toThrow(/too long/)
    late=false
    await expect(checkNam(file)).resolves.toMatchObject({allowed:true})
    expect(sent).toHaveBeenCalledTimes(2)
    expect(terminate).toHaveBeenCalledTimes(4)
  })

  it('explains each rejected window using the same measured mean, tail and maximum limits',()=>{
    const pass=assess(new Float64Array(BLOCKS).fill(.25))
    const reason=(data:Float64Array)=>timingMessage({sustained:true,reports:[pass,assess(data)]})
    const times=new Float64Array(BLOCKS).fill(.25)
    expect(reason(times.fill(0,0,1))).toContain('timer resolution')
    expect(reason(times.fill(.5*PERIOD_MS))).toContain('average reached 45%')
    expect(reason(times.fill(.25).fill(.7*PERIOD_MS,0,21))).toContain('99th percentile reached 60%')
    const worst=reason(times.fill(.25).fill(.9*PERIOD_MS,0,1))
    expect(worst).toContain('Stopped at window 2 of 4')
    expect(worst).toContain('one block reached 85%')
  })

  it('rejects unsafe worker preview bytes without altering the original source',async()=>{
    const amp=new File(['{}'],'local.nam')
    const dry=Float32Array.of(.1,.2)
    const signal=new AbortController().signal
    let preview:Float32Array
    vi.stubGlobal('Worker',class{
      onmessage!:(event:object)=>void
      terminate(){}
      postMessage(){this.onmessage({data:{preview}})}
    })
    for(const value of [17,-17,NaN,Infinity]){
      preview=Float32Array.of(.25,value)
      await expect(previewNam({amp},dry,signal)).rejects.toThrow(/verify/)
    }
    preview=Float32Array.of(.25,-.25)
    await expect(previewNam({amp},dry,signal)).resolves.toEqual(preview)
    expect(dry).toEqual(Float32Array.of(.1,.2))
  })
})

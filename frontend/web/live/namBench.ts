import { RATE } from '../session'
import { LiveNam, QUANTUM, type NamSetup } from './nam'

export const PERIOD_MS = QUANTUM * 1000 / RATE
export const BLOCKS = 2048
const warmup = 192

const meanLimit=.45*PERIOD_MS,p99Limit=.6*PERIOD_MS,maxLimit=.85*PERIOD_MS

function headroom(minMs:number,meanMs:number,p99Ms:number,maxMs:number) {
  return minMs>0 && meanMs<meanLimit && p99Ms<p99Limit && maxMs<maxLimit
}

// Build the explanation from the same verified limits used for admission.
// A worker-provided message alone cannot claim that a rejected rig passed.
export function timingMessage(report:Pick<ReturnType<typeof benchmark>,'reports'|'sustained'>){
  const index=report.reports.findIndex(r=>!r.allowed)
  if(index<0)return 'Timing check passed. Test with headphones at low volume.'
  const row=report.reports[index]
  const reasons=[]
  if(row.minMs<=0)reasons.push('timer resolution is insufficient')
  if(row.meanMs>=meanLimit)reasons.push('average reached 45% of the block time')
  if(row.p99Ms>=p99Limit)reasons.push('99th percentile reached 60%')
  if(row.maxMs>=maxLimit)reasons.push('at least one block reached 85%')
  const scope=report.sustained?'Stopped at window '+(index+1)+' of '+windows:'Live NAM unavailable'
  return scope+' · '+reasons.join(', ')+'. Use offline NAM.'
}

// Reserve most of the typical callback for the rest of the graph, capture,
// UI load and scheduling jitter. One excursion can veto the entire run.
export function assess(times: Float64Array) {
  if (times.length !== BLOCKS || !times.every(t => Number.isFinite(t) && t >= 0))
    throw Error('The NAM timing check did not complete.')
  times.sort()
  const blocks = times.length
  const meanMs = times.reduce((sum, t) => sum + t, 0) / blocks
  const p99Ms = times[Math.ceil(blocks * .99) - 1]
  const maxMs = times[blocks - 1]
  // Coarsened clocks can report zero for most calls and mask short bursts.
  const minMs = times[0]
  const precise = minMs > 0
  const allowed = headroom(minMs,meanMs,p99Ms,maxMs)
  const message = !precise ? 'Timer resolution is insufficient. Use offline NAM.' :
    allowed ? 'Timing check passed. Test with headphones at low volume.' :
    'Insufficient timing margin for live monitoring. Use offline NAM.'
  return { blocks, minMs, meanMs, p99Ms, maxMs, allowed, message }
}

// Keep the existing headroom gate for each consecutive window. Averaging
// a hot window into three idle ones would admit a previously refused rig.
export const windows=4
export function sustainedReport(times:Float64Array){
  if(times.length!==windows*BLOCKS) throw Error('Incomplete sustained NAM timing check.')
  const reports=Array.from({length:windows},(_,i)=>assess(times.subarray(i*BLOCKS,(i+1)*BLOCKS)))
  return combine(reports)
}
function combine(reports:ReturnType<typeof assess>[]){
  const failed=reports.find(r=>!r.allowed)
  return {blocks:reports.length*BLOCKS,meanMs:Math.max(...reports.map(r=>r.meanMs)),
    p99Ms:Math.max(...reports.map(r=>r.p99Ms)),maxMs:Math.max(...reports.map(r=>r.maxMs)),
    allowed:!failed,message:(failed??reports[0]).message}
}
// Reconstruct the gate from the measured windows at the worker boundary.
// A stale, partial or internally inconsistent report cannot admit a chain.
export function verifiedTiming(report:ReturnType<typeof benchmark>,sustained:boolean) {
  const {reports,reactorBytes}=report
  const expected=sustained?windows:1
  if(report.sustained!==sustained || !Number.isSafeInteger(reactorBytes) || reactorBytes<=0 ||
      !Array.isArray(reports) || !reports.length || reports.length>expected ||
      report.blocks!==reports.length*BLOCKS || report.allowed && reports.length!==expected)return false
  for(let i=0;i<reports.length;i++){
    const row=reports[i]
    if(!row || row.blocks!==BLOCKS || (i<reports.length-1 && !row.allowed))return false
    const {minMs,meanMs,p99Ms,maxMs}=row
    // Rounding the sum of 2,048 equal intervals can land just outside
    // the observed bounds. The admission thresholds remain exact.
    if(![minMs,meanMs,p99Ms,maxMs].every(t=>Number.isFinite(t)&&t>=0))return false
    const rounding=Number.EPSILON*BLOCKS*maxMs
    if(minMs>p99Ms || p99Ms>maxMs || meanMs<minMs-rounding || meanMs>maxMs+rounding ||
        row.allowed!==headroom(minMs,meanMs,p99Ms,maxMs))return false
  }
  const summary=report.allowed?combine(reports):reports[reports.length-1]
  return report.allowed===summary.allowed && report.meanMs===summary.meanMs &&
    report.p99Ms===summary.p99Ms && report.maxMs===summary.maxMs
}

export function benchmark(setup: NamSetup,sustained=false) {
  const processor = new LiveNam(setup)
  const input = new Float32Array(QUANTUM), output = new Float32Array(QUANTUM)
  const times = new Float64Array(sustained?windows*BLOCKS:BLOCKS)
  const reports:ReturnType<typeof assess>[]=[]
  let seed = 17, min = Infinity, max = -Infinity
  for (let block = -warmup; block < times.length; ++block) {
    for (let i = 0; i < QUANTUM; ++i) {
      seed = Math.imul(seed, 1664525) + 1013904223 | 0
      input[i] = seed / 2 ** 33
    }
    const before = performance.now()
    const ok = processor.process(input, output, QUANTUM)
    const elapsed = performance.now() - before
    if (!ok) throw Error('This capture produced unsafe output. Live NAM is disabled.')
    if (block < 0) continue
    times[block] = elapsed
    for (let i = 0; i < QUANTUM; ++i) {
      min = Math.min(min, output[i])
      max = Math.max(max, output[i])
    }
    if((block+1)%BLOCKS===0) {
      // A hot or silent window is not interchangeable with one good window.
      if(max-min<1e-6)throw Error('This capture produced no signal. Live NAM is disabled.')
      const end=block+1
      const result=assess(times.subarray(end-BLOCKS,end))
      reports.push(result)
      if(sustained && !result.allowed) return {...result,blocks:end,sustained,reports,reactorBytes:processor.reactorBytes,
        message:'Stopped at window '+end/BLOCKS+' of '+windows+'. '+result.message}
      min=Infinity
      max=-Infinity
    }
  }
  return {...combine(reports),sustained,reports,reactorBytes:processor.reactorBytes}
}

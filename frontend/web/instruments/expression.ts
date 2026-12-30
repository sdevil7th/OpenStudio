import { localStep, type Control, type Lane, type Pattern } from './pattern'

export const lanes = ['bend','expression'] as const
export const initial = {bend:0,expression:127}
export function compare(a:Control,b:Control) {
  return a.step-b.step || Number(a.lane==='expression')-Number(b.lane==='expression')
}
export function level(points: Control[], lane: Lane, step: number) {
  for (let i=points.length-1;i>=0;--i)
    if (points[i].step<=step && points[i].lane===lane) return points[i].value
  return initial[lane]
}

// Hold the last event per lane at a snapped step. Earlier events are sorted
// by absolute tick and stable file order by the importer before this pass.
export function compact(points:Control[]) {
  const entries = new Map<number,Control>()
  for (const p of points) entries.set(p.step*2 + Number(p.lane==='expression'),p)
  return [...entries.values()].sort(compare)
}

// Chase each lane across a cut or silent gap, retaining state until the next
// event in that lane. Search the pre-sorted channel just once per segment.
export function sliceControls(points:Control[]|undefined, start:number, steps:number):Control[] {
  if (!points?.length) return []
  let lo=0,hi=points.length
  while (lo<hi) {
    const mid=(lo+hi)>>>1
    if (points[mid].step < start) lo=mid+1
    else hi=mid
  }
  const result:Control[]=[]
  for (const lane of lanes) {
    for (let i=lo-1;i>=0;--i) {
      if (points[i].lane!==lane) continue
      if (points[i].value!==initial[lane]) result.push({...points[i],step:0})
      break
    }
  }
  for (let i=lo;i<points.length && points[i].step<start+steps;i++)
    result.push({...points[i],step:points[i].step-start})
  return compact(result)
}

// Each run spans an exact grid interval. Pitch changes affect the read rate,
// never the note's end frame. The duration of the source includes the bend
// before its attack and release envelopes are generated. One continuous read
// cursor across changes avoids phase resets. Short CC11 ramps suppress steps.
export function performanceRuns(pattern:Pattern) {
  const result=[]
  const values={...initial}
  let cursor=0
  const points=pattern.controls ?? []
  for (let step=0;step<pattern.bars*16;step++) {
    const previous=values.expression
    while (cursor<points.length && points[cursor].step===step) {
      const point=points[cursor++]
      values[point.lane]=point.value
    }
    const width = localStep(pattern,step+1)-localStep(pattern,step)
    const ratio = 2 ** (values.bend / (6*(values.bend<0 ? 8192:8191)))
    result.push({width,ratio,from:previous/127,to:values.expression/127})
  }
  return result
}

type Run=ReturnType<typeof performanceRuns>[number]
export function sourceLength(runs:Run[]) {
  return Math.round(runs.reduce((n,r)=>n+r.width*r.ratio,0))
}
export function mixPerformance(samples:Float32Array, start:number, source:Float32Array, runs:Run[]) {
  let position=0, out=start
  for (const {width,ratio,from,to} of runs) {
    const ramp = out!==start && from!==to
    for (let j=0;j<width;j++) {
      const i=Math.floor(position)
      const a=source[i] ?? 0, b=source[i+1] ?? 0
      const gain=ramp && j<96 ? from+(to-from)*j/96 : to
      samples[out++]+=(a+(b-a)*(position-i))*gain
      position+=ratio
    }
  }
}

import {generateControllerLFOEvents,generateControllerLineEvents,transformControllerEvents,
  type ControllerInterpolationMode,type ControllerLFOShape} from '../../src/utils/midiControllerLanes'
import {compact,initial,level} from './expression'
import type {Control,Lane} from './pattern'

export type Shape=ControllerInterpolationMode|ControllerLFOShape|'transform'|'reverse'|'thin'
export const shapes:Record<Shape,string>={
  linear:'Linear ramp',step:'Step',curve:'Curve',parabola:'Parabola',
  sine:'Sine',triangle:'Triangle',square:'Square',sawUp:'Saw up',sawDown:'Saw down',
  transform:'Scale, offset and tilt',reverse:'Reverse',thin:'Thin held values',
}
export type ShapeSettings={mode:Shape;first:number;last:number;curve:number;cycles:number;
  scale:number;offset:number;tilt:number;tolerance:number}

function valid(n:number,lo:number,hi:number,label:string){
  if(!Number.isInteger(n)||n<lo||n>hi)throw Error(label+' must be a whole number from '+lo+' to '+hi+'.')
  return n
}

// Desktop generators use seconds. Using one unit per step keeps the
// controller grid exact even at fractional tempos and after a clip cut.
export function shapeController(points:Control[],lane:Lane,steps:number,start:number,end:number,s:ShapeSettings){
  valid(steps,1,128,'Pattern length')
  valid(start,0,steps-1,'First step')
  valid(end,start,steps-1,'Last step')
  const valueMin=lane==='bend'?-8192:0,valueMax=lane==='bend'?8191:127
  const span=valueMax-valueMin
  const range={startTime:start,endTime:end,stepSeconds:1,valueMin,valueMax}
  const current=Array.from({length:end-start+1},(_,i)=>({time:start+i,value:level(points,lane,start+i)}))
  const {mode}=s
  const line=mode==='linear'||mode==='step'||mode==='curve'||mode==='parabola'
  let values:number[]
  if(mode==='transform'){
    if(start===end&&s.tilt!==0)throw Error('Use at least two steps to tilt the lane.')
    values=transformControllerEvents(current,{valueMin,valueMax,valueAnchor:lane==='bend'?0:64,
      valueScale:valid(s.scale,-400,400,'Scale')/100,valueOffset:valid(s.offset,-span,span,'Offset'),
      tilt:valid(s.tilt,-span,span,'Tilt')}).map(p=>p.value)
  }else if(mode==='reverse')values=current.map(p=>p.value).reverse()
  else if(mode==='thin'){
    // The portable grid holds values. Desktop line interpolation would
    // remove essential points on a held ramp. Bound each step's error.
    const tolerance=valid(s.tolerance,0,span,'Tolerance')
    let previous=current[0].value
    values=current.map((point,i)=>{
      if(i===current.length-1||Math.abs(previous-point.value)>tolerance)previous=point.value
      return previous
    })
  }else{
    if(end===start)throw Error('Use at least two steps for a line or wave.')
    const first=valid(s.first,valueMin,valueMax,'Start value')
    const last=valid(s.last,valueMin,valueMax,'End value')
    if(line)values=generateControllerLineEvents({...range,interpolation:mode,startValue:first,
      endValue:last,curve:s.mode==='curve'?valid(s.curve,-99,99,'Curve')/100:0}).map(p=>p.value)
    else{
      if(end-start<2)throw Error('Use at least three steps for a wave.')
      if(first>=last)throw Error('Keep the low value below the high value.')
      const cycles=valid(s.cycles,1,Math.floor((end-start)/2),'Cycles')
      if(mode==='sine'&&cycles*2===end-start)throw Error('Use more than two steps per sine cycle.')
      values=generateControllerLFOEvents({...range,shape:mode,
        centerValue:(first+last)/2,depth:(last-first)/2,rateHz:cycles/(end-start)}).map(p=>p.value)
    }
  }
  const next=points.filter(p=>p.lane!==lane||p.step<start||p.step>end)
  let previous=start?level(points,lane,start-1):initial[lane]
  for(const [i,value] of values.entries()){
    if(value!==previous)next.push({lane,step:start+i,value})
    previous=value
  }
  // The last inserted point must not leak into an untouched held step.
  if(end+1<steps){
    const after=level(points,lane,end+1)
    if(previous!==after)next.push({lane,step:end+1,value:after})
  }
  const result=compact(next)
  const changed=result.length!==points.length||result.some((p,i)=>p.step!==points[i].step||
    p.value!==points[i].value||p.lane!==points[i].lane)
  return {points:result,values,changed}
}

import { POINT_LIMIT, type Lane } from './mixerAutomation'
import { valueAt } from './mix'
import { FRAME_LIMIT, type Point } from './session'

export function levelAt(line:Point[]|undefined,lane:Lane,frame:number) {
  return line?.length ? valueAt(line,frame) : lane==='automation'?1:0
}

// Capture at the displayed audio clock. Collapse same-tick changes, preserve
// the end of holds and trim straight-line runs. Never discard existing points
// outside the written interval to make a gesture fit the lane.
export class TouchWrite {
  readonly points:Point[]=[]
  private collapsed?:Point
  constructor(readonly lane:Lane, readonly line:Point[]|undefined) {}
  write(frame:number,gain:number) {
    const p=this.points, last=p.at(-1)
    if (!Number.isSafeInteger(frame) || frame<0 || frame>FRAME_LIMIT || last && frame<last.frame ||
      !Number.isFinite(gain) || gain>1 || gain<(this.lane==='panLine'?-1:0))
      throw Error('Playback moved outside this automation pass. The previous lane was kept.')
    if (last?.frame===frame) {
      p.pop()
      // Replacing a sample also invalidates the straight-line decision
      // based on its prior value. Restore the hold endpoint before pruning.
      if (this.collapsed) p.push(this.collapsed)
    }
    this.collapsed=undefined
    const a=p.at(-2),b=p.at(-1)
    if (a && b && Math.abs((gain-a.gain)*(b.frame-a.frame)/(frame-a.frame)+a.gain-b.gain)<1e-8)
      this.collapsed=p.pop()
    if(p.length>=POINT_LIMIT) throw Error('The pass exceeds 128 points. Try a shorter move.')
    p.push({frame,gain})
  }
  finish(frame:number) {
    const first=this.points[0],last=this.points.at(-1)
    if(!first || !last) throw Error('Move the control during playback.')
    if (frame===first.frame) throw Error('Hold the slider a little longer to record a pass. The previous lane was kept.')
    if (frame!==last.frame) this.write(frame,last.gain)
    const points=new Map<number,Point>()
    for (const p of this.line??[]) if(p.frame<first.frame || p.frame>frame) points.set(p.frame,p)
    // Ease in and out over at most 5 ms inside the gesture. Adjacent guard
    // points retain the prior envelope precisely on all unaffected frames.
    for(const edge of [first.frame-1,frame+1]) if(edge>=0 && edge<=FRAME_LIMIT)
      points.set(edge,{frame:edge,gain:levelAt(this.line,this.lane,edge)})
    const fade=Math.min(240,Math.floor((frame-first.frame)/3))
    if(fade>0) {
      points.set(first.frame,{frame:first.frame,gain:levelAt(this.line,this.lane,first.frame)})
      points.set(frame,{frame,gain:levelAt(this.line,this.lane,frame)})
    }
    for (const p of this.points) {
      const at=Math.min(frame-fade,Math.max(first.frame+fade,p.frame))
      points.set(at,{frame:at,gain:p.gain})
    }
    if(points.size>POINT_LIMIT) throw Error('The pass exceeds 128 points. Shorten it or thin the existing lane.')
    return [...points.values()].sort((a,b)=>a.frame-b.frame)
  }
}

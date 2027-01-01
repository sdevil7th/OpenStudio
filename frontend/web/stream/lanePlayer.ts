import type { Point } from '../session'
import type { Lane } from '../mixerAutomation'

export type Curves={automation?:Point[];panLine?:Point[]}
export type Touch={track:number;bus?:number;lane:Lane;value:number|null}

// A cursor per prepared envelope avoids a binary search for every audio sample.
// Reading a seek or loop simply relocates the segment. No block allocations.
export class LanePlayer {
  private index=0
  private last=-1
  private remaining=0
  private offset=0
  private target:number|null=null
  private previous=0
  constructor(private readonly points:Point[]|undefined,private readonly empty:number) {this.previous=empty}
  touch(value:number|null) {
    this.target=value
    this.remaining=240
    this.offset=this.previous
  }
  read(frame:number) {
    let next=this.target
    if (next===null) {
      const line=this.points
      if (line?.length) {
        if (frame<this.last) this.index=0
        this.last=frame
        while(this.index<line.length && line[this.index].frame<=frame) ++this.index
        const a=line[this.index-1], b=line[this.index]
        next=!a ? b.gain : !b ? a.gain : a.gain+(b.gain-a.gain)*((frame-a.frame)/(b.frame-a.frame))
      } else next=this.empty
    }
    if (this.remaining>0) next+=(this.offset-next)*(--this.remaining/240)
    this.previous=next
    return next
  }
}

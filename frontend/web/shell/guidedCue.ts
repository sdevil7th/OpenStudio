import {end,type Session} from '../session'
import {checkSpan,punchWindow} from '../stream/range'
import {takeSlots,type InputRoute} from '../live/input'
import {recordPlan} from '../live/recordPlan'
import type {Cue} from './cues'

export interface GuidedCue {
  input:InputRoute
  bytes:number
  following:boolean
  armed:boolean
  busy:boolean
  review?:{cue:Cue;clip:string}
  start:(cue:Cue)=>void
}

// One speaker and one dry destination per pass. Existing punch assignments,
// approval and the audio occupying the cue are not part of this edit.
export function guidedPlan(doc:Session,cue:Cue,{input,bytes,following}:Pick<GuidedCue,'input'|'bytes'|'following'>){
  if(!doc.cues?.includes(cue))throw Error('The line changed. Select the saved cue again.')
  if(following)throw Error('Stop following external clock for guided recording.')
  if(takeSlots(input)!==1)throw Error('Turn off separate input tracks before recording a single voice.')
  checkSpan(cue,end(doc))
  const plan=recordPlan({start:cue.from,punchEnd:cue.to,following:false,tracks:doc.tracks.length,
    clips:doc.tracks.reduce((n,t)=>n+t.clips.length,0),bytes},input)
  if(plan.error)throw Error(plan.error)
  return {lead:cue.from-punchWindow(cue,0).cue,count:doc.countIn??0,destination:doc.tracks.length+1}
}

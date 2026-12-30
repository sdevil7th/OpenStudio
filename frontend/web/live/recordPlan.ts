import { FRAME_LIMIT, RATE, TRACK_LIMIT } from '../session'
import { availableFrames, takeSlots, type InputRoute } from './input'

export interface TakePlan {
  start:number
  punchEnd?:number
  tracks:number
  clips:number
  bytes:number
  following:boolean
}

// The host still makes the final admission decision just before asking for
// microphone access. Storage estimates and routes can change while editing.
export function recordPlan(plan:TakePlan,route:InputRoute,space?:StorageEstimate){
  const slots=takeSlots(route)
  if(plan.tracks+slots>TRACK_LIMIT) return {error:'This take needs '+slots+' free recording lane'+(slots===1?'':'s')+'. Free a track or start a new session.'}
  if(plan.clips+slots>512) return {error:'The take would exceed the 512 clip limit. Start a new session.'}
  const timeline=FRAME_LIMIT-plan.start
  const source=availableFrames(plan.bytes,route)
  const disk=availableFrames(plan.bytes,route,space,plan.following)
  const punch=plan.punchEnd===undefined?undefined:plan.punchEnd-plan.start
  if(timeline<=0 || (punch!==undefined && timeline<punch)) return {error:'Move the playhead or punch range earlier in the timeline.'}
  const needed=punch??RATE
  if(source<needed) return {error:'Not enough audio capacity. Use fewer channels or start a new session.'}
  if(disk<needed) return {error:'Insufficient device storage for a recoverable take. Free space before recording.'}
  return {frames:punch??Math.min(timeline,disk),estimated:!!space?.quota && space.usage!==undefined}
}

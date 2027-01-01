import { clipLanes, layerLimit } from '../clipLanes'
import type { Snapshot } from '../library'
import { TRACK_LIMIT, type Session, type Track, validate } from '../session'
import { defaultPatch, patchPins, takeSlots, type InputRoute } from './input'
import { locked } from '../shell/clipPolicy'
import { editTime } from '../shell/timeSelection'

// Transport only. Never arm from history, a project, sync or recovery.
export interface TakeRouting { targets:string[]; replace:boolean; repeatLayer?:string }

// Repeating needs an input the browser can request by exact ID and verify
// again on every take. A default alias can silently follow another device.
export function layerRoute(doc:Session,input:InputRoute,targets:string[]) {
  const device=input.device
  if(!device || device==='default' || device==='communications') return
  const patch=input.patch??defaultPatch
  return JSON.stringify([doc.id,device,input.deviceLabel,input.mode,!!input.separate,patch.width,
    patchPins(patch),!!input.safe,!!input.requireUnprocessed,targets])
}

export function checkArmed(doc:Session,plan:TakeRouting,input:InputRoute) {
  checkTargets(doc,plan,takeSlots(input))
  if(plan.repeatLayer && plan.repeatLayer!==layerRoute(doc,input,plan.targets))
    throw Error('The recording assignments changed. Arm the tracks again.')
}

export function afterTake(start:TakeRouting|undefined,current:TakeRouting|undefined,routed:boolean) {
  // A delayed save must not re-arm a cancelled, interrupted or retired route.
  return routed&&start===current&&current?.repeatLayer&&!current.replace?current:undefined
}

export function unavailable(doc:Session,t:Track) {
  if(t.id===doc.desktop?.trackId) return 'Desktop print'
  if(t.recordSafe) return 'Record-safe'
  if(t.takeGroup) return 'Alternate takes'
  if(t.clips.some(c=>locked(c) || c.groupId)) return 'Locked or grouped clips'
  if(clipLanes(t.clips).count>=layerLimit) return 'Layer limit'
  return ''
}

export function checkTargets(doc:Session,plan:TakeRouting,count:number) {
  if(doc.tracks.length+count>TRACK_LIMIT) throw Error('Keep '+count+' free track '+(count===1?'slot':'slots')+' to recover the recording before routing.')
  if(plan.replace&&plan.repeatLayer) throw Error('Replace assignments are for one take only.')
  const active=plan.targets.filter(Boolean)
  if(plan.targets.length!==count || !active.length || new Set(active).size!==active.length)
    throw Error('Choose a different recording destination for each input.')
  for(const id of active) {
    const t=doc.tracks.find(item=>item.id===id)
    if(!t || unavailable(doc,t)) throw Error('Recheck the recording destinations in Input monitoring & latency.')
  }
  // Each boundary can cut up to three pre-existing layers per destination.
  const reserved=plan.replace ? active.length*2*(layerLimit-1) : 0
  if(doc.tracks.reduce((sum,t)=>sum+t.clips.length,0)+count+reserved>512)
    throw Error('Too many clips to guarantee a safe recording. Choose new tracks or free some space.')
}

// The normal journal always seals independent dry tracks. Route a successful
// take in the same history command, leaving that rescue copy untouched on error.
export function routeTake(previous:Session,raw:Snapshot,plan:TakeRouting):Snapshot {
  const fresh=raw.doc.tracks.slice(previous.tracks.length)
  checkTargets(previous,plan,fresh.length)
  if(fresh.some(t=>t.clips.length!==1)) throw Error('Unexpected new take.')
  let next=raw
  for(const [i,id] of plan.targets.entries()) {
    if(!id) continue
    const t=next.doc.tracks.find(track=>track.id===id)!
    const clip=fresh[i].clips[0]
    const from=clip.start,to=from+clip.length
    if(plan.replace) {
      const ids=new Set(t.clips.filter(c=>!c.level?.muted && c.start<to && c.start+c.length>from).map(c=>c.id))
      if(ids.size) next=editTime(next,{from,to},'mute',ids).next
    }
    const tracks=next.doc.tracks.filter(track=>track.id!==fresh[i].id).map(track=>{
      if(track.id!==id) return track
      const clips=[...track.clips,clip].sort((a,b)=>a.start-b.start)
      return {...track,clips,...(clipLanes(clips).count>1 && {layers:true as const})}
    })
    next={...next,doc:{...next.doc,tracks}}
  }
  validate(next.doc,next.media)
  return next
}

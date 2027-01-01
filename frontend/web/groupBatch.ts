import { checkProcessing } from './channels'
import { groups, checkGroups } from './groups'
import type { Session, Track } from './session'

export type GroupAction = 'main' | 'master' | 'post' | 'pre' | 'raw' | 'remove' | 'mute' | 'unmute' | 'level'

// Adding a send is explicit. Never convert an existing send to a main route
// or silently reset a customised send level. Disconnected automation is kept.
export function canBatch(track:Track, bus:number, action:GroupAction) {
  const sent = track.sends?.find(s=>s.bus===bus)
  switch (action) {
    case 'master': return track.bus!==undefined || !!track.mainOff
    case 'main': return !sent && (track.bus!==bus || !!track.mainOff)
    case 'mute': return !!sent && !sent.muted
    case 'unmute': return !!sent?.muted
    case 'level':
    case 'remove': return !!sent
    default: return track.bus!==bus && !sent
  }
}

export function routeBatch(doc:Session, chosen:ReadonlySet<string>, bus:number, action:GroupAction, gain=.25): Session {
  const buses=groups(doc)
  checkGroups(buses)
  if (!Number.isInteger(bus) || !buses[bus] || !chosen.size) throw Error('Choose a group and tracks.')
  if(!Number.isFinite(gain)||gain<0||gain>1) throw Error('Choose a send level from 0 to 100%.')
  const missing=new Set(chosen)
  const tracks=doc.tracks.map(track=>{
    if (!missing.delete(track.id)) return track
    if (!canBatch(track,bus,action)) throw Error('Routing changed. Check the selected tracks again.')
    if (action==='main' || action==='master')
      return {...track, bus:action==='main' ? bus : undefined, mainOff:false}
    const sends=action==='remove'?track.sends!.filter(s=>s.bus!==bus)
      :action==='raw'||action==='pre'||action==='post'?[...(track.sends??[]),{bus,gain,pre:action!=='post',...(action==='raw'&&{preFx:true as const}),muted:false}]
      :track.sends!.map(s=>s.bus!==bus?s:action==='level'?{...s,gain}:{...s,muted:action==='mute'})
    const next={...track,sends:sends.length ? sends : undefined}
    checkProcessing(next)
    return next
  })
  if (missing.size) throw Error('Tracks changed. Choose the tracks again.')
  return {...doc,tracks,buses}
}

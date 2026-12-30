import { levelFor, setLevel } from './clipLevel'
import { clipLanes, checkPlacement } from './clipLanes'
import { independent, locked, lockMessage } from './shell/clipPolicy'
import { colors, FRAME_LIMIT, TRACK_LIMIT, uid, type Clip, type Session, type Track } from './session'

export function setLayers(doc:Session, track:Track, enabled:boolean):Session {
  if (!doc.tracks.includes(track) || track.id===doc.desktop?.trackId)
    throw Error('Choose a current, editable track.')
  if (!enabled && clipLanes(track.clips).count>1)
    throw Error('Move or trim overlapping clips before switching layers off.')
  const next={...track}
  if(enabled) next.layers=true
  else delete next.layers
  return {...doc,tracks:doc.tracks.map(t=>t===track ? next : t)}
}

export type LayerEdit='move'|'copy'|'extract'

export function canCrossfade(placed:Pick<Clip,'start'|'length'>,other:Clip) {
  if(locked(other)) return false
  const [first,second]=placed.start<other.start?[placed,other]:[other,placed]
  return first.start<second.start && second.start<first.start+first.length-1 &&
    second.start+second.length>first.start+first.length
}

// The source media, trimmed ramp anchors and both dry and wet recipes remain
// immutable. Only user-requested copies receive new IDs. A move keeps its ID
// across tracks (mix settings belong to the destination).
export function placeLayer(doc:Session, clip:Clip, action:LayerEdit, destination:string, start:number, fade?:{id:string;shape:number}) {
  const source=doc.tracks.find(t=>t.clips.includes(clip))
  if(!source || source.id===doc.desktop?.trackId) throw Error('Choose an editable source clip.')
  if(locked(clip)) throw Error(lockMessage)
  if(clip.groupId && action!=='copy') throw Error('Ungroup this clip before moving one layer independently.')
  if(action==='extract') {
    if (source.clips.length<2) throw Error('This clip already has its own track.')
    if (doc.tracks.length>=TRACK_LIMIT) throw Error('A new track needs one free track slot.')
    const added:Track={...source,id:uid(),name:(clip.name+' layer').slice(0,100),clips:[clip],
      color:colors[doc.tracks.length%colors.length]}
    delete added.layers
    delete added.takeGroup
    const tracks=doc.tracks.flatMap(t=>t===source ? [{...t,clips:t.clips.filter(c=>c!==clip)},added] : [t])
    return {doc:{...doc,tracks},selected:clip.id}
  }
  const target=doc.tracks.find(t=>t.id===destination)
  if(!target || target.id===doc.desktop?.trackId) throw Error('Choose an editable destination track.')
  if(!Number.isSafeInteger(start) || start<0 || start+clip.length>FRAME_LIMIT)
    throw Error('Place the entire clip inside the 30-minute timeline.')
  if(action==='move' && source===target && start===clip.start)
    throw Error('Change the position or choose a different destination.')
  if(action==='copy' && doc.tracks.reduce((n,t)=>n+t.clips.length,0)>=512)
    throw Error('Free one of the 512 clip slots before copying.')
  const placed=action==='copy' ? {...independent(clip),id:uid(),start} : {...clip,start}
  const tracks:Track[]=[]
  for (const t of doc.tracks) {
    if (t!==target && t!==source) {tracks.push(t); continue}
    const kept=t===source && action==='move' ? t.clips.filter(c=>c!==clip) : t.clips
    if(t===target) {
      const next={...t,layers:true as const,clips:[...kept,placed].sort((a,b)=>a.start-b.start)}
      checkPlacement(next)
      tracks.push(next)
    } else if(kept.length) tracks.push(kept===t.clips?t:{...t,clips:kept})
  }
  let changed={...doc,tracks}
  if(fade) {
    const other=target.clips.find(c=>c.id===fade.id && (c!==clip || action==='copy'))
    if(!other || !canCrossfade(placed,other)) throw Error('Choose an overlapping clip with a clear leading or trailing edge.')
    const [outgoing,incoming]=placed.start<other.start?[placed,other]:[other,placed]
    const level={...levelFor(outgoing),fadeOutShape:fade.shape}
    changed=setLevel(changed,outgoing,outgoing.name,level,incoming.id,fade.shape)
  }
  return {doc:changed,selected:placed.id}
}

// Lanes are a projection of immutable clip geometry. Resolve membership
// again for every command, including after Undo, a trim or a reordering.
export function trackLanes(track:Track){
  const {count,lanes}=clipLanes(track.clips)
  const rows=Array.from({length:count},():Clip[]=>[])
  track.clips.forEach((clip,i)=>rows[lanes[i]].push(clip))
  return rows
}

export type LaneEdit='mute'|'unmute'|'separate'|'all'

export function editLane(doc:Session,track:Track,index:number,action:LaneEdit){
  if(!doc.tracks.includes(track)||track.id===doc.desktop?.trackId||!track.layers)
    throw Error('Choose a current layered track outside the desktop reference.')
  const rows=trackLanes(track)
  if(rows.length<2||!Number.isInteger(index)||!rows[index])
    throw Error('The lane changed. Open the track again.')
  const clips=action==='all'?rows.slice(1).flat():rows[index]
  if(clips.some(locked))throw Error(lockMessage)
  if(clips.some(c=>c.groupId))throw Error('Ungroup these clips before editing a lane independently.')
  const chosen=new Set(clips)
  const replace=(current:Track,...added:Track[])=>{
    const tracks=doc.tracks.flatMap(t=>t===track?[current,...added]:[t])
    return {...doc,tracks}
  }
  if(action==='mute'||action==='unmute'){
    const muted=action==='mute'
    if(clips.every(c=>!!c.level?.muted===muted))
      throw Error(muted?'All clips on this lane are already muted.':'No muted clips on this lane.')
    return replace({...track,clips:track.clips.map(c=>!chosen.has(c)||!!c.level?.muted===muted?c:
      {...c,level:{...levelFor(c),muted}})})
  }
  if(action!=='all'&&action!=='separate')throw Error('Choose a lane action.')
  if(track.takeGroup)throw Error('Separate alternate takes before moving whole lanes.')
  if(doc.tracks.some(t=>t.duck?.key===track.id))
    throw Error('Another channel uses this track as a sidechain key. Change that assignment before separating lanes.')
  const added=action==='all'?rows.length-1:1
  if(doc.tracks.length+added>TRACK_LIMIT)
    throw Error('Leave room for '+added+' new '+(added===1?'track':'tracks')+' within the 32-track limit.')
  // Reuse source clips and their IDs, including sampler / dialogue pins.
  // Channel processing, automation and routing use immutable snapshots.
  // Keep the existing channel at its original position, with its spacer.
  const next=rows.flatMap((group,i)=>{
    if(action==='all'?i===0:i!==index)return []
    const suffix=' · Lane '+(i+1)
    const name=track.name.slice(0,100-suffix.length).replace(/[\uD800-\uDBFF]$/,'')+suffix
    const copy:Track={...track,id:uid(),name,clips:group}
    delete copy.layers
    delete copy.spacer
    return [copy]
  })
  return replace({...track,clips:track.clips.filter(c=>!chosen.has(c))},...next)
}

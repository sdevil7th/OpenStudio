import {organize,type FolderEdit} from './trackFolders'
import {retain} from '../editing'
import type {Snapshot} from '../library'
import {colors,end,TRACK_LIMIT,uid,validate,type Session,type Track} from '../session'
import {locked} from './clipPolicy'
import {audibleTrack} from '../groups'

export type TrackAction='mute'|'unmute'|'toggleMute'|'solo'|'unsolo'|'toggleSolo'|'toggleSoloSafe'|'duplicate'|'remove'|'safe'|'unsafe'
  |FolderEdit|{create:number;name:string;beside?:{id:string;side:'before'|'after';path:string[]}}|{move:'before'|'after';destination:string}

function editable({doc}:Snapshot,t:Track){
  if(!doc.tracks.includes(t)||doc.desktop?.trackId===t.id) throw Error('Select an editable track.')
}

function checkRemoval(doc:Session,selected:Track[],others:Track[]) {
  const clips=selected.flatMap(t=>t.clips)
  if(clips.some(locked)) throw Error('Unlock the clips before removing these tracks.')
  const groups=new Set(clips.map(c=>c.groupId).filter(Boolean))
  if(others.some(t=>t.clips.some(c=>c.groupId && groups.has(c.groupId))))
    throw Error('Select every track with linked clips or ungroup those clips first.')
  const ids=new Set(clips.map(c=>c.id))
  if(doc.pads?.some(p=>p && ids.has(p.id))) throw Error('Reassign the sample pads using these tracks first.')
  if(doc.cues?.some(c=>[c.take,...c.alternates??[]].some(t=>t && ids.has(t.clip))))
    throw Error('Review dialogue approvals and alternates using these tracks first.')
}

// A duplicate must not join groups in the source. Preserve relationships
// across the entire batch and leave a single copied member independent.
function remap(ids:(string|undefined)[]) {
  const seen=new Set<string>(),newIds=new Map<string,string>()
  for(const id of ids) {
    if(!id) continue
    if(seen.has(id) && !newIds.has(id)) newIds.set(id,uid())
    seen.add(id)
  }
  return newIds
}

function copyTracks(all:Track[],selected:Track[]) {
  const takes=remap(selected.map(t=>t.takeGroup))
  const groups=remap(selected.flatMap(t=>t.clips.map(c=>c.groupId)))
  const copies=new Map<Track,Track>()
  for(const t of selected) {
    const clips=t.clips.map(c=>{
      const clip={...c,id:uid()}
      const group=c.groupId && groups.get(c.groupId)
      if(group) clip.groupId=group
      else delete clip.groupId
      return clip
    })
    const track={...t,id:uid(),name:t.name.slice(0,93)+' copy',color:colors[(all.length+copies.size)%colors.length],clips}
    const take=t.takeGroup && takes.get(t.takeGroup)
    if(take) track.takeGroup=take
    else delete track.takeGroup
    copies.set(t,track)
  }
  return {rows:all.flatMap(t=>copies.has(t)?[t,copies.get(t)!]:[t]),tracks:[...copies.values()].map(t=>t.id)}
}

function setFlag(track:Track,action:Exclude<TrackAction,object|'duplicate'|'remove'>):Track {
  if(action==='safe') return track.recordSafe?track:{...track,recordSafe:true}
  if(action==='unsafe') {
    if(!track.recordSafe) return track
    const next={...track}
    delete next.recordSafe
    return next
  }
  if(action==='toggleSoloSafe'){
    const next={...track}
    if(track.soloSafe)delete next.soloSafe
    else next.soloSafe=true
    return next
  }
  if(action==='toggleMute') return {...track,muted:!track.muted}
  if(action==='toggleSolo') return {...track,soloed:!track.soloed}
  if(action==='mute' || action==='unmute') {
    const muted=action==='mute'
    return track.muted===muted?track:{...track,muted}
  }
  if(action==='solo' || action==='unsolo') {
    const soloed=action==='solo'
    return track.soloed===soloed?track:{...track,soloed}
  }
  throw Error('Choose a track action.')
}

// The caller publishes the returned snapshot in one history command. Resolve
// stable IDs at commit time, always in project order, including empty tracks.
export function manageTracks(state:Snapshot,ids:readonly string[],action:TrackAction):{next:Snapshot;tracks:string[]} {
  const {doc,media}=state
  const all=doc.tracks
  function finish(rows:Track[],tracks:string[]) {
    const updated={...doc,tracks:rows}
    const next=action==='remove'?retain(updated,media):{doc:updated,media}
    validate(next.doc,next.media)
    return {next,tracks}
  }
  if(typeof action==='object' && 'create' in action) {
    const {create,name,beside}=action
    let at=all.length
    if(beside!==undefined){
      at=all.findIndex(t=>t.id===beside.id)
      if(at<0||all[at].id===doc.desktop?.trackId||JSON.stringify(all[at].folderPath??[])!==JSON.stringify(beside.path))
        throw Error('The neighbouring track or its folder changed. Choose a track again.')
      if(beside.side==='after')at++
      else if(beside.side!=='before')throw Error('Choose before or after.')
    }
    if(!Number.isInteger(create) || create<1 || create+all.length>TRACK_LIMIT)
      throw Error('Choose a positive track count within the 32-track limit.')
    const base=name.trim()||'Audio'
    const suffixLength=create===1?0:1+String(create).length
    if(base.length+suffixLength>100 || /[\u0000-\u001f\u007f]/.test(base)) throw Error('Use a track name of up to 100 characters including numbering.')
    const added=Array.from({length:create},(_,i)=>({
      id:uid(),name:create===1?base:base+' '+(i+1),color:colors[(all.length+i)%colors.length],
      muted:false,soloed:false,volume:1,clips:[],
      ...(beside?.path.length&&{folderPath:beside.path.slice()}),
    }))
    return finish([...all.slice(0,at),...added,...all.slice(at)],added.map(t=>t.id))
  }
  const wanted=new Set(ids)
  const selected=all.filter(t=>wanted.has(t.id))
  if(!selected.length || wanted.size!==ids.length || selected.length!==wanted.size)
    throw Error('The track selection changed. Select each track once.')
  for(const t of selected) editable(state,t)
  if(typeof action==='object') {
    if('folder' in action || 'spacer' in action) {
      const rows=organize(all,selected,action)
      const tracks=selected.map(t=>t.id)
      return rows.every((t,i)=>t===all[i])?{next:state,tracks}:finish(rows,tracks)
    }
    // Resolve the anchor after extraction. Selection order and the original
    // positions on either side of the destination must not affect insertion.
    const rows=all.filter(t=>!wanted.has(t.id))
    const anchor=rows.findIndex(t=>t.id===action.destination)
    if(anchor<0 || action.destination===doc.desktop?.trackId)
      throw Error('Choose an unselected, editable destination track.')
    if(action.move!=='before' && action.move!=='after') throw Error('Choose before or after.')
    rows.splice(anchor+(action.move==='after'?1:0),0,...selected)
    const tracks=selected.map(t=>t.id)
    return rows.every((t,i)=>t===all[i])?{next:state,tracks}:finish(rows,tracks)
  }
  if(action==='duplicate') {
    if(selected.length+all.length>TRACK_LIMIT) throw Error('The project has reached its track limit.')
    const {rows,tracks}=copyTracks(all,selected)
    return finish(rows,tracks)
  }
  if(action==='remove') {
    const others=all.filter(t=>!wanted.has(t.id))
    checkRemoval(doc,selected,others)
    const affected=new Set(selected.map(t=>t.takeGroup))
    const rows=others.map(t=>{
      if(!t.takeGroup || !affected.has(t.takeGroup) || others.some(x=>x!==t && x.takeGroup===t.takeGroup)) return t
      const remaining={...t}
      delete remaining.takeGroup
      return remaining
    })
    return finish(rows,[])
  }
  const rows=all.map(t=>wanted.has(t.id)?setFlag(t,action):t)
  const tracks=selected.map(t=>t.id)
  return rows.every((t,i)=>t===all[i])?{next:state,tracks}:finish(rows,tracks)
}

export function changeTrack(state:Snapshot,t:Track,remove:boolean){
  editable(state,t)
  const {next,tracks}=manageTracks(state,[t.id],remove?'remove':'duplicate')
  const clip=next.doc.tracks.find(row=>row.id===tracks[0])?.clips[0]
  return {next,selection:clip?[clip.id]:[]}
}
export function isolatedTrack(state:Snapshot,t:Track){
  editable(state,t)
  const track={...t,muted:false,soloed:false,takeGroup:undefined}
  const {desktop:_,...rest}=state.doc
  const doc:Session={...rest,tracks:[track]}
  // Preserve the original key clips for dry detection only. Bound sharing
  // to the selected channel even when the source plays past its end.
  const to=end(doc)
  const key=t.duck && state.doc.tracks.find(row=>row.id===t.duck!.key)
  if(key)doc.tracks.push({
    id:key.id,name:key.name,color:key.color,muted:true,soloed:false,volume:0,
    layers:key.layers,clips:key.clips,
  })
  if(doc.masterMuted||doc.master===0||!audibleTrack(doc,track,false)||!t.clips.some(c=>!c.level?.muted))
    throw Error('Check the master, routing and clip mutes before exporting.')
  const result=retain(doc,state.media)
  validate(doc,result.media)
  return {snapshot:result,range:key?{from:0,to}:undefined}
}

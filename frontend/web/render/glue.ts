import {retain} from '../editing'
import {audibleTrack} from '../groups'
import type {Snapshot} from '../library'
import {colors,PROJECT_LIMIT,storageBytes,TRACK_LIMIT,uid,validate,type Clip,type DiskSound,type Track} from '../session'
import {locked,lockMessage} from '../shell/clipPolicy'
import type {PrintPlan} from './freeze'

// Ranges are half-open. Three simultaneous layers still count as one span
// of overlap, and adjacent edits have neither a gap nor a shared frame.
function coverage(clips:Clip[]) {
  const events=clips.flatMap(c=>[{at:c.start,delta:1},{at:c.start+c.length,delta:-1}]).sort((a,b)=>a.at-b.at)
  const from=events[0].at
  let last=from, active=0, gap=0, overlap=0
  for(const event of events) {
    if(!active) gap+=event.at-last
    if(active>1) overlap+=event.at-last
    active+=event.delta
    last=event.at
  }
  return {from,to:last,gap,overlap}
}

export function planGlue({doc,media}:Snapshot,ids:ReadonlySet<string>,budget:number) {
  if(ids.size<2) throw Error('Select at least two audio clips to glue.')
  const selected=doc.tracks.map(track=>({track,clips:track.clips.filter(c=>ids.has(c.id))})).filter(row=>row.clips.length)
  const clips=selected.flatMap(row=>row.clips)
  if(clips.length!==ids.size) throw Error('The selection changed. Select the audio clips again.')
  if(selected.some(({track})=>track.id===doc.desktop?.trackId)) throw Error('The desktop print is locked.')
  if(clips.some(locked)) throw Error(lockMessage)
  if(clips.some(c=>c.groupId)) throw Error('Ungroup the selected clips before gluing.')
  if(selected.some(({track})=>track.takeGroup)) throw Error('Unlink the selected take sets first.')
  if(clips.some(c=>c.pattern || c.processing?.pattern)) throw Error('Use Join MIDI for patterns or select ordinary audio clips.')
  if(clips.some(c=>c.processing || c.warpSource)) throw Error('Glue would lose editable processing or warp sources. Select plain audio clips.')
  if(clips.some(c=>c.level?.muted || c.level?.gain===0)) throw Error('Unmute selected clips and raise any zero clip gain before gluing.')
  if(doc.pads?.some(p=>p && ids.has(p.id))) throw Error('Reassign sample pads using these clips before gluing.')
  if(doc.cues?.some(c=>[c.take,...c.alternates??[]].some(t=>t && ids.has(t.clip))))
    throw Error('Review dialogue approvals and alternates using these clips first.')
  validate(doc,media)
  const {from,to,gap,overlap}=coverage(clips)
  if(selected.length===1) {
    if(selected[0].track.clips.some(c=>!ids.has(c.id) && c.start<to && c.start+c.length>from))
      throw Error('The join spans an unselected clip on this track. Include it or move it first.')
  } else {
    if(doc.tracks.length>=TRACK_LIMIT) throw Error('Free one track for the dry sum before gluing.')
    if(doc.tracks.some(t=>t.soloed)||doc.buses?.some(b=>b.soloed)) throw Error('Clear track and group solos before mixing to a new track.')
    if(selected.some(({track})=>!audibleTrack(doc,track,false)))
      throw Error('Check mutes, levels and routing. Each source track needs an open signal path before a dry mix.')
  }
  // Budget the staged stereo print alongside the originals. Never rely on
  // reclaiming a source that may still be referenced by another clip or Undo.
  if(!Number.isSafeInteger(budget) || storageBytes(media)+(to-from)*8>Math.min(budget,PROJECT_LIMIT))
    throw Error('Not enough project storage for this stereo join. Free space or shorten the selection.')

  const dry:Track[]=selected.map(({track,clips})=>({
    id:track.id,name:track.name,color:track.color,muted:false,soloed:false,volume:1,clips,
    ...(track.layers && {layers:true}),
  }))
  const isolated=retain({id:doc.id,name:doc.name,tracks:dry},media)
  validate(isolated.doc,isolated.media)
  const plan:PrintPlan={isolated,from,to,unclipped:true}
  return {...plan,tracks:dry.length,clips:clips.length,gap,overlap}
}

// The caller owns the worker, rejects stale replies and commits this snapshot
// once. The worker has checked each sample for finiteness while rendering.
export function installGlue(state:Snapshot,ids:ReadonlySet<string>,budget:number,pcm:DiskSound) {
  const {from,to,tracks:count}=planGlue(state,ids,budget)
  if(pcm?.kind!=='pcm-f32' || pcm.frames!==to-from || !Array.isArray(pcm.planes) || pcm.planes.length!==2 ||
    ![0,1].every(i=>pcm.planes[i] instanceof Blob && pcm.planes[i].size===pcm.frames*4))
    throw Error('Incomplete stereo join. Your original clips are unchanged.')
  const asset=uid(), id=uid()
  const name=count===1?'Glued audio':'Glued dry mix'
  const joined:Clip={asset,id,name,offset:0,start:from,length:to-from}
  const tracks=state.doc.tracks.map(track=>{
    if(!track.clips.some(c=>ids.has(c.id))) return track
    const clips=track.clips.filter(c=>!ids.has(c.id))
    if(count===1) {
      clips.push(joined)
      clips.sort((a,b)=>a.start-b.start)
    }
    return {...track,clips}
  })
  if(count>1) tracks.push({id:uid(),name,color:colors[tracks.length%colors.length],
    volume:1,muted:false,soloed:false,clips:[joined]})
  const next=retain({...state.doc,tracks},new Map(state.media).set(asset,pcm))
  validate(next.doc,next.media)
  return {...next,id}
}

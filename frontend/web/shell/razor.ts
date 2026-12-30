import {clipLanes} from '../clipLanes'
import {levelFor,sliceClip} from '../clipLevel'
import {retain} from '../editing'
import type {Snapshot} from '../library'
import {end,uid,validate,type Clip,type Session,type Track} from '../session'
import type {Span} from '../stream/range'
import {locked,lockMessage,pinnedTimeSources,protectLocked,protectSource} from './clipPolicy'
import {copyClips,type Clipboard} from './selection'

export type RazorArea={from:number;to:number;ids:string[]}
export type RazorAction='copy'|'cut'|'clear'|'mute'|'unmute'|'split'
type Result={next:Snapshot;ids:string[];clipboard?:Clipboard}

export {pinnedTimeSources} from './clipPolicy'

// Capture a lane exactly once. Adjacent clips can reuse its index, other
// layers never join the mark. Painting cannot target the desktop print.
export function laneArea(doc:Session,track:Track,lane:number,{from,to}:Span):RazorArea {
  if(track.id===doc.desktop?.trackId || !doc.tracks.includes(track))
    throw Error('Choose an editable lane in the current arrangement.')
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||from>=to||to>end(doc))
    throw Error('Drag a wider area within the song or turn off Snap.')
  const {lanes}=clipLanes(track.clips)
  const ids=track.clips.filter((c,i)=>lanes[i]===lane && c.start<to && c.start+c.length>from).map(c=>c.id)
  if(!ids.length)throw Error('Drag across audio on this lane.')
  return {from,to,ids}
}

// Erase only the selected portions of existing marks. A parallel voice keeps
// both its original extent and its clipboard anchor. Never change the clips.
export function subtractArea(tracks:Track[],areas:readonly RazorArea[],remove:RazorArea) {
  const clips=new Map<string,Clip>()
  for(const t of tracks)for(const clip of t.clips)clips.set(clip.id,clip)
  const ids=new Set(remove.ids)
  const result:RazorArea[]=[]
  let changed=false
  function overlaps(id:string,from:number,to:number) {
    const c=clips.get(id)
    if(!c)throw Error('A marked source changed. Select its tracks and lanes again.')
    return from<to && c.start<to && c.start+c.length>from
  }
  for(const area of areas){
    const from=Math.max(area.from,remove.from),to=Math.min(area.to,remove.to)
    const affected:string[]=[],keep:string[]=[]
    for(const id of area.ids)
      (ids.has(id) && overlaps(id,from,to)?affected:keep).push(id)
    if(!affected.length){result.push(area);continue}
    changed=true
    if(keep.length)result.push({...area,ids:keep})
    for(const side of [{from:area.from,to:from},{from:to,to:area.to}]) {
      const part=affected.filter(id=>overlaps(id,side.from,side.to))
      if(part.length)result.push({...side,ids:part})
    }
  }
  if(!changed)throw Error('Choose a marked part of these lanes to subtract.')
  if(result.length>32)throw Error('This would leave more than 32 razor areas. Remove a mark first.')
  return result
}

// Resolve the captured clip IDs once. A lane's visible ordinal can change
// after a split, so never re-query lanes against the intermediate document.
export function razorIntervals(doc:Session,areas:readonly RazorArea[]) {
  if(areas.length>32) throw Error('Choose up to 32 razor areas.')
  const duration=end(doc)
  const sources=new Map<string,Clip>()
  for(const track of doc.tracks) if(track.id!==doc.desktop?.trackId)
    for(const clip of track.clips) sources.set(clip.id,clip)
  const ranges=new Map<string,Span[]>()
  for(const {from,to,ids} of areas) {
    if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||from>=to||to>duration)
      throw Error('Keep each razor area within the song, at least one frame long.')
    if(!Array.isArray(ids)||!ids.length||ids.length>512||new Set(ids).size!==ids.length)
      throw Error('Choose each clip once per razor area.')
    for(const id of ids) {
      const clip=sources.get(id)
      if(!clip||clip.start>=to||clip.start+clip.length<=from)
        throw Error('A razor area no longer matches editable audio. Select its tracks and layers again.')
      const slice={from:Math.max(from,clip.start),to:Math.min(to,clip.start+clip.length)}
      const spans=ranges.get(id)
      if(spans) spans.push(slice)
      else ranges.set(id,[slice])
    }
  }
  for(const [id,spans] of ranges) {
    if(spans.length===1) continue
    const union:Span[]=[]
    for(const span of spans.sort((a,b)=>a.from-b.from)) {
      const previous=union.at(-1)
      if(previous && span.from<=previous.to) previous.to=Math.max(previous.to,span.to)
      else union.push(span)
    }
    ranges.set(id,union)
  }
  return ranges
}

function cutPiece(clip:Clip,from:number,to:number,first:boolean) {
  const piece=sliceClip(clip,from-clip.start,to-from)
  if(!first) piece.id=uid()
  return piece
}

export function editAreas(state:Snapshot,areas:readonly RazorArea[],action:RazorAction):Result {
  if(!areas.length) throw Error('Choose 1–32 razor areas.')
  if(!['copy','cut','clear','mute','unmute','split'].includes(action)) throw Error('Choose a razor action.')
  const {doc,media}=state
  validate(doc,media)
  const ranges=razorIntervals(doc,areas)
  const copying=action==='cut'||action==='copy', removing=action==='cut'||action==='clear'
  const mute=action==='mute'||action==='unmute'
  const pinned=pinnedTimeSources(doc)
  const ids:string[]=[],copied=new Set<string>(),fragments:Track[]=[]
  let changed=false,count=0
  const limit='These razor areas exceed 512 clips. Select fewer areas or layers.'
  const tracks=doc.tracks.map(track=>{
    const clips:Clip[]=[],pieces:Clip[]=[]
    let edited=false
    for(const clip of track.clips) {
      const spans=ranges.get(clip.id)
      if(!spans) {clips.push(clip);continue}
      if(copying) {
        if(copied.size+spans.length>512) throw Error(limit)
        for(const [i,span] of spans.entries()) {
          const piece=cutPiece(clip,span.from,span.to,i===0)
          copied.add(piece.id)
          pieces.push(piece)
        }
      }
      if(action==='copy') continue
      if(locked(clip)) throw Error(lockMessage)
      const stop=clip.start+clip.length
      const whole=spans.length===1 && spans[0].from===clip.start && spans[0].to===stop
      if(mute && !!clip.level?.muted===(action==='mute')) {clips.push(clip);continue}
      if(action==='split' && whole) {ids.push(clip.id);clips.push(clip);continue}
      if(clip.groupId) throw Error('Ungroup the clips in these areas before editing.')
      protectSource(doc,clip.id,pinned)
      edited=changed=true
      const first=clips.length
      let cursor=clip.start
      for(const {from,to} of spans) {
        if(cursor<from) clips.push(cutPiece(clip,cursor,from,clips.length===first))
        if(!removing) {
          const piece=cutPiece(clip,from,to,clips.length===first)
          if(mute) piece.level={...levelFor(piece),muted:action==='mute'}
          ids.push(piece.id)
          clips.push(piece)
        }
        cursor=to
      }
      if(cursor<stop) clips.push(cutPiece(clip,cursor,stop,clips.length===first))
      if(count+clips.length>512) throw Error(limit)
    }
    if(copying) fragments.push({...track,clips:pieces.sort((a,b)=>a.start-b.start)})
    count+=clips.length
    return edited?{...track,clips:clips.sort((a,b)=>a.start-b.start)}:track
  })
  if(count>512) throw Error(limit)
  // Keep absolute track indices and silence at both ends of the selection.
  // The clipboard owns its media even if Cut retires the last local reference.
  const clipboard=copying?{
    ...copyClips({doc:{...doc,tracks:fragments},media},copied),
    start:Math.min(...areas.map(area=>area.from)),end:Math.max(...areas.map(area=>area.to)),
  }:undefined
  if(action==='copy') return {next:state,ids:[],clipboard}
  if(!changed) throw Error(action==='split'?'No clip crosses a razor boundary.':'The selected audio already has that mute setting.')
  const updated={...doc,tracks}
  protectLocked(doc,updated)
  const next=retain(updated,media)
  validate(next.doc,next.media)
  return {next,ids,clipboard}
}

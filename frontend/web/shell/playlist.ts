import { clipLanes } from '../clipLanes'
import { levelFor, readLevel, sliceClip } from '../clipLevel'
import { independent } from './clipPolicy'
import { retain } from '../editing'
import { audibleTrack } from '../groups'
import { candidates, chooseTake, takePeers } from './takes'
import { colors, FRAME_LIMIT, RATE, TRACK_LIMIT, uid, type Clip, type Media, type Session, type Track } from '../session'
import type { Span } from '../stream/range'
import { gridFrame, type Grid } from './grid'

// A draft points to the immutable original clips. Moving its boundaries
// never overwrites a source, reorders takes or accumulates rounding errors.
export interface Piece extends Span { track: Track; source: Clip }

export function allPieces(track: Track): Piece[] {
  return track.clips.map(source=>({track,source,from:source.start,to:source.start+source.length}))
}

function checkSpan({from,to}: Span) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from<0 || to>FRAME_LIMIT || from>=to)
    throw Error('Choose a start before the end within the 30-minute timeline.')
}

function within(pieces: Piece[], span:Span) {
  checkSpan(span)
  return pieces.filter(p=>p.from<span.to && p.to>span.from).map(p=>({
    ...p,from:Math.max(span.from,p.from),to:Math.min(span.to,p.to),
  }))
}

// A silent hole in the chosen source must not erase a previous decision.
export function replacePhrase(draft: Piece[], track:Track, span: Span): Piece[] {
  const phrase = within(allPieces(track),span)
  // Count the union of covered time. One layer cannot hide a hole by
  // contributing the missing duration a second time.
  let covered=span.from
  for(const p of phrase) {
    if(p.from>covered) break
    covered=Math.max(covered,p.to)
  }
  if (covered!==span.to)
    throw Error('Choose a range covered by this take. Tap a source clip to use its full range.')
  const before = span.from ? within(draft,{from:0,to:span.from}) : []
  const after = span.to<FRAME_LIMIT ? within(draft,{from:span.to,to:FRAME_LIMIT}) : []
  const result: Piece[] = []
  for (const p of [...before,...phrase,...after]) {
    const last = result.at(-1)
    if (last?.source===p.source && last.track===p.track && last.to===p.from) last.to=p.to
    else result.push(p)
  }
  if (result.length>512) throw Error('A playlist supports up to 512 clips.')
  return result
}


// Position both lanes in one common view. A narrow selection keeps at least
// 250 ms of context, and zooming never invents audio outside the take bank.
export function phraseView(span:Span,duration:number):Span {
  checkSpan(span)
  if(span.to>duration)throw Error('Select a range within the take bank.')
  const width=Math.min(duration,Math.max(RATE/4,Math.ceil((span.to-span.from)*1.5)))
  const from=Math.max(0,Math.min(duration-width,Math.floor((span.from+span.to-width)/2)))
  return {from,to:from+width}
}

export function swipeRange(view:Span,grid:Grid,start:number,end:number):Span {
  checkSpan(view)
  function frame(x:number) {
    const here=view.from+Math.round(Math.min(1,Math.max(0,x))*(view.to-view.from))
    return Math.max(view.from,Math.min(view.to,gridFrame(here,grid)))
  }
  const a=frame(start),b=frame(end)
  return {from:Math.min(a,b),to:Math.max(a,b)}
}

export interface Handoff extends Span {at:number; leaving:string; entering:string}

// The audition chooser and the printed/saved versions use the same bounded
// handles. Hard cuts still have an audition point, but no overlap.
export function handoffRanges(pieces:Piece[],ms:number) {
  const cuts:Handoff[]=[]
  handoffs(pieces,ms,cuts)
  return cuts
}

// Match the desktop's centered handoff, in integer frames. A piece may
// borrow handles only from its original visible clip, never from a trimmed
// recording or an unrelated neighboring phrase.
function handoffs(pieces:Piece[],ms:number,cuts?:Handoff[]) {
  if(!Number.isInteger(ms)||ms<0||ms>50) throw Error('Choose a handoff from 0 to 50 ms.')
  const windows=pieces.map(({from,to})=>({from,to,incoming:0,outgoing:0}))
  if(!ms && !cuts) return windows
  const half=ms*RATE/2000
  // Adjacent array entries are not necessarily the voices at the cut.
  // Collect every layer meeting each side. A shared envelope keeps their
  // relative levels and uses only handles available on *all* those layers.
  let begin=0
  for(let i=1;i<pieces.length;i++){
    if(pieces[i-1].track===pieces[i].track) continue
    const at=pieces[i].from
    const outgoing:number[]=[], incoming:number[]=[]
    let before=half, after=half
    for(let k=begin;k<i;k++) {
      const p=pieces[k]
      if (p.to>at) throw Error('Choose non-overlapping take ranges before adding a handoff.')
      if (p.to!==at) continue
      outgoing.push(k)
      before=Math.min(before,Math.floor((at-p.from)/2))
      after=Math.min(after,p.source.start+p.source.length-at)
    }
    begin=i
    if (!outgoing.length) continue
    for(let k=i;k<pieces.length && pieces[k].from===at;k++) {
      const p=pieces[k]
      incoming.push(k)
      before=Math.min(before,at-p.source.start)
      after=Math.min(after,Math.floor((p.to-at)/2))
    }
    cuts?.push({at,from:at-before,to:at+after,leaving:pieces[outgoing[0]].track.name,entering:pieces[i].track.name})
    if(!ms)continue
    if(before+after<2) throw Error('Choose a cut with more source audio or set handoff to 0 ms.')
    for(const k of outgoing) {
      windows[k].to+=after
      windows[k].outgoing=before+after-1
    }
    for(const k of incoming) {
      windows[k].from-=before
      windows[k].incoming=before+after-1
    }
  }
  return windows
}

function transition(clip:Clip,incoming:number,outgoing:number) {
  if(!incoming&&!outgoing) return clip
  const level=levelFor(clip)
  const {skip,span,fadeIn,fadeOut}=level
  // The portable level model has only two ramps. Preserve a curved outer
  // edge and refuse a second gain shape that would overwrite an active one.
  if((incoming && (skip<fadeIn || skip+incoming>span-fadeOut)) ||
     (outgoing && (skip+clip.length>span-fadeOut || skip+clip.length-outgoing<fadeIn)))
    throw Error('This cut intersects a source fade. Move the cut or set handoff to 0 ms.')
  const start=incoming?0:skip
  return {...clip,level:readLevel({
    ...level,skip:start,span:outgoing?start+clip.length:span-(skip-start),
    ...(incoming && {fadeIn:incoming,fadeInShape:0}),
    ...(outgoing && {fadeOut:outgoing,fadeOutShape:0}),
  },clip.length,FRAME_LIMIT)}
}

function clips(pieces:Piece[], tracks:Track[],ms=0) {
  if (!pieces.length || pieces.length>512) throw Error('Choose a playlist with 1 to 512 clips.')
  const windows=handoffs(pieces,ms)
  const result=pieces.map((p,i)=>{
    checkSpan(p)
    const c=p.source
    if (p.from<c.start || p.to>c.start+c.length ||
        !tracks.includes(p.track) || !p.track.clips.includes(c))
      throw Error('The source selection changed. Reopen Alternate takes.')
    const {from,to,incoming,outgoing}=windows[i]
    return transition({ ...independent(sliceClip(c,from-c.start,to-from)), id:uid() },incoming,outgoing)
  })
  result.sort((a,b)=>a.start-b.start)
  const layered=clipLanes(result).count>1
  return {clips:result,...(layered && {layers:true as const})}
}

// Each saved version is an ordinary, independently editable track in the
// same alternate set. Its clips share source assets, never clip identities.
export function savePlaylist(doc:Session, anchor:Track, ids:ReadonlySet<string>, draft:Piece[], title:string,ms=0) {
  const members = candidates(doc,anchor).filter(t=>ids.has(t.id))
  if (members.length<2 || members.length!==ids.size || !members.includes(anchor))
    throw Error('Choose at least two takes in the same set.')
  const name=title.trim()
  if (!name || name.length>100 || /[\x00-\x1f\x7f]/.test(name))
    throw Error('Name the playlist using up to 100 characters.')
  if (doc.tracks.some(t=>t.name.trim().toLowerCase()===name.toLowerCase()))
    throw Error('Choose a different name to distinguish this playlist.')
  if (doc.tracks.length>=TRACK_LIMIT) throw Error('A new playlist needs one available track.')
  const target:Track={ ...anchor, id:uid(),name,color:colors[doc.tracks.length%colors.length],
    muted:false,soloed:false,...clips(draft,members,ms) }
  if (doc.tracks.reduce((n,t)=>n+t.clips.length,target.clips.length)>512)
    throw Error('The playlist would exceed the project limit of 512 clips.')
  // Even an unchecked peer must stay linked and silent when a new playlist
  // goes live. The existing take switcher carries the group's solo state.
  const linked=new Set([...ids,...takePeers(doc,anchor).map(t=>t.id),target.id])
  const next=chooseTake({...doc,tracks:[...doc.tracks,target]},anchor,linked,target)
  return {doc:next,track:next.tracks[next.tracks.length-1]}
}

// Preview on the base strip, exactly as the assembled track will sound in
// isolation. The transport stops at the requested cut. No settings are saved.
export function playlistPreview(doc:Session, media:Media, anchor:Track, draft:Piece[], span:Span,ms=0) {
  const options=candidates(doc,anchor)
  const excerpt=within(draft,span)
  if (!excerpt.length) throw Error('The selected range contains no clips.')
  if (!options.includes(anchor)) throw Error('Choose an editable base take.')
  // Plan against the whole playlist before trimming the audition. A seek
  // inside an overlap must retain both voices and both original fade phases.
  const full=ms ? clips(draft,options,ms).clips : undefined
  const audible=full?full.filter(c=>c.start<span.to && c.start+c.length>span.from).map(c=>{
    const start=Math.max(span.from,c.start)
    return sliceClip(c,start-c.start,Math.min(span.to,c.start+c.length)-start)
  }):clips(excerpt,options).clips
  const track={...anchor, muted:false,soloed:false,clips:audible,...(clipLanes(audible).count>1 && {layers:true as const})}
  if (!audibleTrack(doc,track,false))
    throw Error('Check the base track, group and master levels and mutes to preview.')
  return retain({ id:uid(),name:'Playlist preview',tracks:[track],
    master:doc.master, masterMono:doc.masterMono, buses:doc.buses },media)
}

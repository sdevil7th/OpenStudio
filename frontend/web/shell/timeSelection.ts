import { levelFor, sliceClip } from '../clipLevel'
import { retain } from '../editing'
import type { Snapshot } from '../library'
import { valueAt } from '../mix'
import { end, FRAME_LIMIT, uid, validate, type Clip, type Point, type Track } from '../session'
import type { Span } from '../stream/range'
import { defaults } from '../metronome/preferences'
import { pinnedTimeSources, protectLocked, protectSource } from './clipPolicy'
import { copyClips } from './selection'

export type TimeAction='split'|'copy'|'cut'|'clear'|'mute'|'unmute'|'remove'|'insert'
export const timeActions = [
  ['split','edit.splitAtSelection','Split at time selection'],
  ['copy','edit.copyWithinSelection','Copy within time selection'],
  ['cut','edit.cutWithinSelection','Cut within time selection'],
  ['clear','portable.clearTime','Clear selected audio'],
  ['mute','portable.muteTime','Mute selected audio'],
  ['unmute','portable.unmuteTime','Unmute selected audio'],
  ['insert','edit.insertSilence','Insert silence'],
  ['remove','edit.deleteWithinSelection','Ripple delete time selection'],
] as const

// Preserve the piecewise-linear value on every surviving sample. Two adjacent
// anchor points protect both sides of the splice from interpolation across it.
function shiftLine(line: Point[]|undefined, {from,to}:Span, insert:boolean) {
  if (!line?.length || line.at(-1)!.frame<from) return line
  const right=insert ? from : to
  const start=insert ? to : from
  const result=line.filter(p=>p.frame<from)
  if(from>0 && result.at(-1)?.frame!==from-1)
    result.push({frame:from-1,gain:valueAt(line,from-1)})
  result.push({frame:start,gain:valueAt(line,right)})
  for(const p of line) if(p.frame>right) result.push({frame:p.frame+start-right,gain:p.gain})
  if(result.length>128 || result.at(-1)!.frame>FRAME_LIMIT)
    throw Error('This edit would exceed the automation lane or timeline limit.')
  return result
}

// Preserve the active BPM immediately after a ripple deletion. The last
// change removed with the gap becomes a splice point unless an exact marker
// already exists at its right edge.
function shiftTempos<T extends {frame:number}>(list:T[],{from,to}:Span,insert:boolean) {
  const delta=to-from
  if(insert) return list.map(m=>m.frame<from?m:{...m,frame:m.frame+delta})
  const before=list.filter(m=>m.frame<from)
  const across=list.filter(m=>m.frame>=from && m.frame<=to).at(-1)
  if(across) before.push({...across,frame:from})
  return before.concat(list.filter(m=>m.frame>to).map(m=>({...m,frame:m.frame-delta})))
}

function shiftMarkers<T extends {from:number;to?:number}>(markers:T[], {from,to}:Span, insert:boolean) {
  const delta=to-from
  const shift=(frame:number)=>insert ? (frame<from ? frame : frame+delta) :
    frame<=from ? frame : Math.max(from,frame-delta)
  const result:T[]=[]
  for (const m of markers) {
    const start=shift(m.from)
    if (m.to===undefined) {
      if (insert || m.from<from || m.from>=to) result.push({...m,from:start})
    } else {
      const finish=insert && m.to===from ? from : shift(m.to)
      if (finish>start) result.push({...m,from:start,to:finish})
    }
  }
  return result
}

function section(c:Clip,from:number,to:number) {
  return sliceClip(c,from-c.start,to-from)
}

// Including a take can bring a second group into scope. Resolve the complete
// closure before asking, without moving anything or changing the user's picks.
export function requiredRippleTracks(tracks:Track[], rows:ReadonlySet<string>, from:number, linked:boolean) {
  const selected=new Set(rows)
  const takes=new Set<string>(), groups=new Set<string>()
  let added=false
  do {
    added=false
    for(const t of tracks) {
      if(!selected.has(t.id)) continue
      if(t.takeGroup) takes.add(t.takeGroup)
      if(linked) for(const c of t.clips) if(c.groupId && c.start+c.length>from) groups.add(c.groupId)
    }
    for(const t of tracks) {
      if(selected.has(t.id)) continue
      if((t.takeGroup && takes.has(t.takeGroup)) || t.clips.some(c=>c.groupId && groups.has(c.groupId))) {
        selected.add(t.id)
        added=true
      }
    }
  } while(added)
  return tracks.filter(t=>selected.has(t.id) && !rows.has(t.id))
}

// Require explicit inclusion of every linked track if a ripple edits a member.
// Within checked rows only, the normal splice still leaves pre-In samples alone.
export function splitsGroup(tracks:Track[], rows:ReadonlySet<string>, from:number) {
  const affected=(c:Clip)=>c.groupId && c.start+c.length>from
  const groups=new Set(tracks.filter(t=>rows.has(t.id)).flatMap(t=>t.clips.filter(affected).map(c=>c.groupId)))
  return groups.size>0 && tracks.some(t=>!rows.has(t.id) && t.clips.some(c=>c.groupId && groups.has(c.groupId)))
}

export function editTime(state:Snapshot, span:Span, action:TimeAction, scope?:ReadonlySet<string>, rows?:ReadonlySet<string>, linked=true) {
  const {doc,media}=state
  const {from,to}=span
  if(!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from<0 || from>=to || to>end(doc))
    throw Error('Select a time range inside the song.')
  const insert=action==='insert'
  const ripple=insert || action==='remove'
  if (rows) {
    const picked=doc.tracks.filter(t=>rows.has(t.id))
    if (!ripple || scope || !rows.size || picked.length!==rows.size || picked.some(t=>t.id===doc.desktop?.trackId))
      throw Error('Choose editable tracks for this ripple edit.')
    const takes=new Set(picked.map(t=>t.takeGroup).filter(Boolean))
    if (doc.tracks.some(t=>t.takeGroup && takes.has(t.takeGroup) && !rows.has(t.id)))
      throw Error('Select every track in the alternate take set to keep it aligned.')
    if (linked && splitsGroup(doc.tracks,rows,from))
      throw Error('Select the other grouped tracks or temporarily ignore groups to ripple independently.')
    if (!picked.some(t=>t.clips.some(c=>c.start+c.length>from)))
      throw Error('No audio would move on these tracks.')
  }
  const globalRipple=ripple && !rows
  if (scope) {
    if (ripple) throw Error('Ripple edits require all tracks.')
    const selected=doc.tracks.flatMap(t=>t.id===doc.desktop?.trackId?[]:t.clips.filter(c=>scope.has(c.id)))
    if (!scope.size || selected.length!==scope.size) throw Error('Select audio from the current editable tracks.')
  }
  const mute=action==='mute' || action==='unmute'
  if (globalRipple && doc.desktop) throw Error('The locked desktop print prevents moving project time.')
  const delta=insert ? to-from : from-to
  if (insert && !rows && end(doc)+delta>FRAME_LIMIT) throw Error('Inserting silence would exceed 30 minutes.')
  const clipboard=action==='copy' || action==='cut' ? editTimeCopy(state,span,scope) : undefined
  if (action==='copy') return {next:state,ids:[],clipboard}
  const pinned=pinnedTimeSources(doc)
  let changed=false
  const ids:string[]=[]
  const tracks=doc.tracks.map(track=>{
    if (rows && !rows.has(track.id)) return track
    if (track.id===doc.desktop?.trackId || (scope && !track.clips.some(c=>scope.has(c.id)))) return track
    const clips:Clip[]=[]
    for (const c of track.clips) {
      if (scope && !scope.has(c.id)) { clips.push(c); continue }
      const a=c.start, b=a+c.length
      if (b<=from) { clips.push(c); continue }
      if (a>=(insert ? from : to)) {
        clips.push(ripple ? {...c,start:a+delta} : c)
        continue
      }
      if (mute && !!c.level?.muted===(action==='mute')) {clips.push(c); continue}
      if (action==='split' && a>=from && b<=to) { ids.push(c.id); clips.push(c); continue }
      // A pad plays the named source window, even if its row is muted.
      // Reusing its ID for a split fragment would silently shorten the pad.
      protectSource(doc,c.id,pinned)
      if (a<from) clips.push(section(c,a,from))
      if (action==='split' || mute) {
        if (mute || a<from || b>to) changed=true
        const mid=section(c,Math.max(a,from),Math.min(b,to))
        if (mute) mid.level={...levelFor(mid),muted:action==='mute'}
        if(a<from) mid.id=uid()
        ids.push(mid.id)
        clips.push(mid)
      } else changed=true
      const boundary=insert ? from : to
      if (b>boundary) {
        const tail=section(c,boundary,b)
        if (a<from || action==='split' || mute) tail.id=uid()
        if (ripple) tail.start+=delta
        clips.push(tail)
      }
    }
    return {...track,clips:clips.sort((a,b)=>a.start-b.start),...(ripple && {
      ...(track.sendLines && {sendLines:track.sendLines.map(bank=>({...bank,
        automation:shiftLine(bank.automation,span,insert),panLine:shiftLine(bank.panLine,span,insert)}))}),
      automation:shiftLine(track.automation,span,insert),panLine:shiftLine(track.panLine,span,insert),
    })}
  })
  if (!changed && !ripple) throw Error(action==='split' ? 'No clip crosses a selected edge.' : 'No editable audio in this range.')
  // Retire only rows actually emptied by this edit. Intentionally empty
  // channels carry mixer settings and participate in ripple automation.
  const result={...doc,tracks:tracks.filter((t,i)=>t.clips.length || !doc.tracks[i].clips.length),
    ...(globalRipple && doc.tempoMarkers && {tempoMarkers:shiftTempos(doc.tempoMarkers,span,insert)}),
    ...(globalRipple && doc.cues && {cues:shiftMarkers(doc.cues,span,insert).filter(c=>c.to-c.from>=48)}),
    ...(globalRipple && doc.markers && {markers:shiftMarkers(doc.markers,span,insert)})}
  if(globalRipple && doc.meterMarkers) {
    const meters=shiftTempos(doc.meterMarkers,span,insert)
    if(meters[0]?.frame===0) {
      const {numerator,denominator,accents}=meters.shift()!
      result.metronome={...(doc.metronome??defaults),numerator,denominator,accents}
    }
    if(meters.length) result.meterMarkers=meters
    else delete result.meterMarkers
  }
  protectLocked(doc,result)
  const next=retain(result,media)
  validate(next.doc,next.media)
  return {next,ids,clipboard}
}

// Keep leading silence and inter-track offsets, including channels removed by Cut.
function editTimeCopy({doc,media}:Snapshot,{from,to}:Span,scope?:ReadonlySet<string>) {
  const ids=new Set<string>()
  const tracks=doc.tracks.map(t=>({...t,clips:t.id===doc.desktop?.trackId ? [] :
    t.clips.filter(c=>(!scope || scope.has(c.id)) && c.start<to && c.start+c.length>from).map(c=>{
      ids.add(c.id)
      return section(c,Math.max(from,c.start),Math.min(to,c.start+c.length))
    })}))
  if (!ids.size) throw Error('No editable audio in this range.')
  return {...copyClips({doc:{...doc,tracks},media},ids),start:from,end:to}
}

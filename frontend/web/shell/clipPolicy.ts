import { isClipEditLocked } from '../../src/utils/clipEditLock'
import type { Clip, Session } from '../session'

export const lockMessage = 'Unlock the selected clips before editing them.'
export function locked(c: Clip) {
  return isClipEditLocked({}, c)
}
// Pads replay a clip by ID. Approved and alternate dialogue takes additionally
// pin its window. A cut must never silently reassign that ID to a fragment.
export function pinnedTimeSources(doc:Session) {
  const pinned=new Set<string>()
  for(const pad of doc.pads??[]) if(pad) pinned.add(pad.id)
  for(const cue of doc.cues??[]) {
    if(cue.take) pinned.add(cue.take.clip)
    for(const take of cue.alternates??[]) pinned.add(take.clip)
  }
  return pinned
}

export function protectSource(doc:Session, id:string, pinned=pinnedTimeSources(doc)) {
  if (!pinned.has(id)) return
  const pads=doc.pads?.flatMap((pad,i)=>pad?.id===id?[i+1]:[])??[]
  if (pads.length) {
    const target=(pads.length===1?'pad ':'pads ')+pads.join(', ')
    throw Error('Open sample pads and reassign '+target+' or choose Unassigned. Save the pad bank first.')
  }
  const cues=doc.cues??[]
  const index=cues.findIndex(c=>c.take?.clip===id || c.alternates?.some(t=>t.clip===id))
  const cue=cues[index]
  const alternate=cue?.alternates?.findIndex(t=>t.clip===id)??-1
  if (alternate>=0) throw Error('Forget alternate '+(alternate+1)+' on dialogue cue '+(index+1)+' before editing its source.')
  throw Error('Clear approval on dialogue cue '+(index+1)+' before editing its source.')
}

export function checkEditFlags(c: Clip, print: boolean) {
  if (c.locked !== undefined && (print || typeof c.locked !== 'boolean') ||
      c.groupId !== undefined && (print || typeof c.groupId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(c.groupId)))
    throw Error('Invalid clip group or lock.')
}

// Group membership belongs to the document. Re-resolve it after every undo,
// pasted copy and reopen. The user can temporarily ignore groups to edit a member.
export function members(doc: Session, ids: readonly string[], linked: boolean) {
  const requested = new Set(ids)
  const all = doc.tracks.flatMap(t=>t.clips)
  const selected = all.filter(c=>requested.has(c.id))
  const groups = new Set(linked ? selected.flatMap(c=>c.groupId ? [c.groupId] : []) : [])
  return groups.size ? all.filter(c=>requested.has(c.id) || c.groupId && groups.has(c.groupId)) : selected
}
export function pickMembers(doc:Session, previous: readonly string[], id:string, extend:boolean, linked:boolean) {
  const picked = members(doc,[id],linked)
  if (!picked.length) return []
  const target = new Set(picked.map(c=>c.id))
  const current = extend ? members(doc,previous,linked) : []
  const others = current.filter(c=>!target.has(c.id)).map(c=>c.id)
  return current.some(c=>c.id===id) ? others : [id,...[...target].filter(key=>key!==id),...others]
}

export type ClipOption = 'lock'|'unlock'|'group'|'ungroup'
export function setClipOption(doc:Session, ids:ReadonlySet<string>, action:ClipOption):Session {
  const selected = doc.tracks.flatMap(t=>t.clips.filter(c=>ids.has(c.id)))
  if (!ids.size || selected.length!==ids.size) throw Error('Select clips in this project.')
  if (doc.desktop && doc.tracks[0].clips.some(c=>ids.has(c.id))) throw Error('The desktop print is locked.')
  if (action==='group' && selected.length<2) throw Error('Select at least two clips to group.')
  if (action==='ungroup' && !selected.some(c=>c.groupId)) throw Error('Select a clip group.')
  if ((action==='group'||action==='ungroup') && selected.some(locked)) throw Error(lockMessage)
  const groupId = action==='group' ? crypto.randomUUID() : undefined
  return {...doc,tracks:doc.tracks.map(t=>!t.clips.some(c=>ids.has(c.id)) ? t : {...t,clips:t.clips.map(c=>{
    if (!ids.has(c.id)) return c
    const next={...c}
    if (action==='lock') next.locked=true
    else if (action==='unlock') delete next.locked
    else if (groupId) next.groupId=groupId
    else delete next.groupId
    return next
  })})}
}

// The final command boundary covers indirect changes such as deleting a track,
// replacing a printed click or crossfading against an unselected locked clip.
// Mixer and track-order changes leave clip data untouched.
export function protectLocked(before:Session, after:Session, unlock?: ReadonlySet<string>) {
  for (const track of before.tracks) {
    if (!track.clips.some(locked)) continue
    const target=after.tracks.find(t=>t.id===track.id)
    if (!target) throw Error(lockMessage)
    if (target.clips===track.clips) continue
    const next=new Map(target.clips.map(c=>[c.id,c]))
    for (const clip of track.clips) {
      if (!locked(clip)) continue
      const replacement=next.get(clip.id)
      if (replacement===clip) continue
      if (!replacement) throw Error(lockMessage)
      const expected={...clip}
      if (unlock?.has(clip.id)) delete expected.locked
      if (JSON.stringify(expected)!==JSON.stringify(replacement)) throw Error(lockMessage)
    }
  }
}

// Never attach pasted pieces or a new comp to a group in the source take.
export function independent(clip:Clip) {
  const copy={...clip}
  delete copy.locked
  delete copy.groupId
  return copy
}

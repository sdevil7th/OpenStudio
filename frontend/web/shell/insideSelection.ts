import type { Session } from '../session'
import type { Span } from '../stream/range'
import { locked, members } from './clipPolicy'

// Match desktop's full containment test in integer frames. Keep only direct
// hits in selection state so ignoring groups never leaves outside clips picked.
export function insideSelection(doc: Session, span: Span, linked: boolean) {
  const {from,to}=span
  const ids:string[]=[]
  if (Number.isSafeInteger(from) && Number.isSafeInteger(to) && from>=0 && to>from) {
    for (const track of doc.tracks) {
      if (track.id===doc.desktop?.trackId) continue
      for (const clip of track.clips) {
        if (clip.start>=from && clip.start+clip.length<=to) ids.push(clip.id)
      }
    }
  }
  const picked=ids.length ? members(doc,ids,linked) : []
  return {ids, outside:picked.length-ids.length, locked:picked.filter(locked).length}
}

import { uid, type Session, type Track } from '../session'

export function candidates(doc: Session, anchor: Track) {
  const editable = doc.tracks.slice(doc.desktop ? 1 : 0).filter(t => t.clips.length)
  return editable.includes(anchor)
    ? editable.filter(t => !t.takeGroup || t.takeGroup === anchor.takeGroup)
    : []
}

export function takePeers(doc: Session, anchor?: Track) {
  return anchor?.takeGroup ? candidates(doc, anchor).filter(t => t.takeGroup === anchor.takeGroup) : []
}

function unlinked(t: Track) {
  const next = { ...t }
  delete next.takeGroup
  return next
}

export function unlinkTakes(doc: Session, anchor: Track) {
  const peers = takePeers(doc, anchor)
  if (!peers.length) throw Error('Select a linked take first.')
  return { ...doc, tracks: doc.tracks.map(t => peers.includes(t) ? unlinked(t) : t) }
}

// Every clip on a track follows the same mute/solo controls. Retain unrelated
// tracks and any manually adjusted mixer settings outside the chosen set.
export function chooseTake(doc: Session, anchor: Track, ids: ReadonlySet<string>, active: Track): Session {
  const members = candidates(doc, anchor).filter(t => ids.has(t.id))
  if (members.length < 2 || members.length !== ids.size || !members.includes(anchor) || !members.includes(active))
    throw Error('Choose at least two editable tracks in the same set.')
  const group = anchor.takeGroup ?? uid()
  const solo = members.some(t => t.soloed)
  const previous = takePeers(doc, anchor)
  return { ...doc, tracks: doc.tracks.map(t =>
    members.includes(t) ? { ...t, takeGroup: group, muted: t !== active, soloed: solo && t === active }
      : previous.includes(t) ? unlinked(t) : t) }
}

export function nextTake(peers: Track[], anchor: Track) {
  if (peers.length < 2) return
  // The mixer is authoritative. After manual overrides use the selection as
  // the starting point when the group no longer has one unique unmuted take.
  const open = peers.filter(t => !t.muted)
  return peers[(peers.indexOf(open.length === 1 ? open[0] : anchor) + 1) % peers.length]
}

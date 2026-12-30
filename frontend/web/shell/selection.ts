import { independent, locked, lockMessage, pinnedTimeSources, protectSource } from './clipPolicy'
import { checkPlacement } from '../clipLanes'
import { sliceClip } from '../clipLevel'
import { retain } from '../editing'
import type { Snapshot } from '../library'
import { FRAME_LIMIT, RATE, TRACK_LIMIT, uid, validate, type Clip, type Media, type Session, type Track } from '../session'
import { nextGridFrame, type Grid } from './grid'

export type SelectionAction = 'move' | 'align-start' | 'align-end' | 'earlier' | 'later' |
  'split' | 'duplicate' | 'delete' | 'cut' | 'copy' | 'paste' | 'paste-new'

export interface Clipboard {
  project: string
  start: number
  end: number
  rows: { index: number; track: Track }[]
  media: Media
}
interface Result {
  state: Snapshot
  ids: string[]
}

export function allEditable(doc: Session) {
  return doc.tracks.flatMap(track => track.id === doc.desktop?.trackId ? [] : track.clips.map(clip => clip.id))
}

function collect(doc: Session, ids: Set<string>) {
  let start = Infinity, end = 0, count = 0
  const rows: Clipboard['rows'] = []
  doc.tracks.forEach((track, index) => {
    const clips = track.clips.filter(clip => ids.has(clip.id))
    if (!clips.length) return
    if (track.id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
    for (const clip of clips) {
      start = Math.min(start, clip.start)
      end = Math.max(end, clip.start + clip.length)
      count++
    }
    rows.push({ index, track: { ...track, clips } })
  })
  if (!count || count !== ids.size) throw Error('Select editable clips in this project.')
  return { project: doc.id, rows, start, end }
}

// Hold immutable references only to selected audio, including the dry material
// retained by processing. This workspace clipboard never uses the OS clipboard.
export function copyClips({ doc, media }: Snapshot, ids: Set<string>): Clipboard {
  const picked = collect(doc, ids)
  const subset = { ...doc, tracks: picked.rows.map(row => row.track) }
  return { ...picked, media: retain(subset, media).media }
}

function sorted(clips: Clip[]) {
  return clips.sort((a, b) => a.start - b.start)
}

function checked(doc: Session, media: Media, ids: string[]): Result {
  const result = retain(doc, media)
  validate(doc, result.media)
  return { state: result, ids }
}

function at(clip: Clip, start: number) {
  if (!Number.isSafeInteger(start) || start < 0 || start + clip.length > FRAME_LIMIT)
    throw Error('The entire selection must fit inside the project timeline.')
  return { ...clip, start }
}

// Ordered by source row. Each null allocates a distinct new channel. The
// ordinary paste path alone can restore a removed source channel by identity.
export type PasteTargets = readonly (string | null)[]

// The pointer anchors the first clipboard row. Review every destination
// before committing, preserving separate mixes rather than folding rows.
export function cursorTargets(doc: Session, clipboard: Clipboard, track?: Track): PasteTargets {
  if (clipboard.project !== doc.id) throw Error('The clipboard belongs to a different project.')
  const start = track ? doc.tracks.indexOf(track) : doc.tracks.length
  if (start < 0) throw Error('This track changed. Choose the paste location again.')
  return clipboard.rows.map((_, i) => {
    const id = doc.tracks[start + i]?.id ?? null
    if (id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
    return id
  })
}

export function checkPasteTargets(doc: Session, clipboard: Clipboard, frame: number, targets: PasteTargets) {
  if (clipboard.project !== doc.id) throw Error('The clipboard belongs to a different project.')
  if (!Number.isSafeInteger(frame) || frame < 0 || frame > FRAME_LIMIT)
    throw Error('Enter a whole frame on the project timeline.')
  if (!targets.length || targets.length !== clipboard.rows.length) throw Error('Choose a destination for each track.')
  const existing = doc.tracks.reduce((n, t) => n + t.clips.length, 0)
  const added = clipboard.rows.reduce((n, row) => n + row.track.clips.length, 0)
  if (existing + added > 512) throw Error('Paste fewer clips to stay within the 512-clip limit.')
  const used = new Set<string>()
  let count = doc.tracks.length
  for (const [i, id] of targets.entries()) {
    const { track } = clipboard.rows[i]
    const destination = id === null ? undefined : doc.tracks.find(t => t.id === id)
    if (id !== null && !destination) throw Error('A destination track is missing. Choose another track.')
    if (id === doc.desktop?.trackId || track.id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
    if (id !== null) {
      if (used.has(id)) throw Error('Choose a different destination for each source track.')
      used.add(id)
    } else if (++count > TRACK_LIMIT) throw Error('Choose existing tracks to stay within the 32-track limit.')
    try {
      const placed = track.clips.map(c => at(c, c.start + frame - clipboard.start))
      checkPlacement(destination
        ? { layers: destination.layers, clips: sorted([...destination.clips, ...placed]) }
        : { layers: track.layers, clips: placed })
    } catch (error) {
      if (!(error instanceof Error)) throw error
      throw Error('Source ' + (i + 1) + ' · ' + error.message)
    }
  }
}

// Remove the moving clips from the collision check as a single set. This
// allows swaps and vertical block moves without erasing the source strips.
export function checkMoveTargets(doc: Session, picked: Clipboard, frame: number, targets: PasteTargets) {
  const tracks = [...doc.tracks]
  for (const {track, index} of picked.rows) {
    const source = tracks[index]
    if (source?.id !== track.id) throw Error('Tracks changed. Select the clips again.')
    const moving = new Set(track.clips)
    if (!moving.size || track.clips.some(locked)) throw Error(lockMessage)
    const remaining = source.clips.filter(clip => !moving.has(clip))
    if (remaining.length + moving.size !== source.clips.length) throw Error('Clips changed. Select the clips again.')
    tracks[index] = {...source, clips: remaining}
  }
  checkPasteTargets({...doc,tracks}, picked, frame, targets)
  if (frame === picked.start && picked.rows.every(({track}, i) => track.id === targets[i]))
    throw Error('Choose another track for at least one source.')
  return tracks
}

export function moveClipsTo(state: Snapshot, picked: Clipboard, frame: number, targets: PasteTargets): Result {
  const tracks = checkMoveTargets(state.doc, picked, frame, targets)
  const ids: string[] = []
  for (const [i, {track, index}] of picked.rows.entries()) {
    const target = targets[i]
    // Leave stationary rows in their original paint and layer order.
    const clips = track.clips.map(clip => {
      ids.push(clip.id)
      return frame === picked.start ? clip : at(clip, clip.start + frame - picked.start)
    })
    if (target === null) {
      tracks.push({...track, takeGroup:undefined, id:uid(), name:(track.name+' (moved)').slice(0,100), clips})
    } else if (target === track.id && frame === picked.start) {
      tracks[index] = state.doc.tracks[index]
    } else {
      const slot = tracks.findIndex(t => t.id === target)
      const destination = tracks[slot]
      tracks[slot] = {...destination, clips: sorted([...destination.clips,...clips])}
    }
  }
  return checked({...state.doc,tracks},state.media,ids)
}

export function pasteClips(state: Snapshot, clipboard: Clipboard, frame: number, target: boolean | PasteTargets): Result {
  const { doc } = state
  const destinations = typeof target === 'boolean' ? undefined : target
  if (destinations) checkPasteTargets(doc, clipboard, frame, destinations)
  if (clipboard.project !== doc.id) throw Error('The clipboard belongs to a different project.')
  const tracks = [...doc.tracks]
  const ids: string[] = []
  const groups = new Map<string,string>()
  const counts = new Map<string,number>()
  for (const {track} of clipboard.rows) for (const c of track.clips)
    if (c.groupId) counts.set(c.groupId,(counts.get(c.groupId)??0)+1)
  for (const [i, { track, index }] of clipboard.rows.entries()) {
    if (track.id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
    const clips = track.clips.map(clip => {
      const id = uid()
      ids.push(id)
      const copy = independent(at(clip, clip.start + frame - clipboard.start))
      const group = clip.groupId
      if (group && counts.get(group)!>1) {
        if (!groups.has(group)) groups.set(group,uid())
        copy.groupId = groups.get(group)
      }
      return { ...copy, id }
    })
    const destination = destinations ? destinations[i] : target ? null : track.id
    const slot = tracks.findIndex(t => t.id === destination)
    if (destination === null) tracks.push({ ...track, takeGroup:undefined, clips, id: uid(), name: (track.name + ' copy').slice(0, 100) })
    else if (slot === -1) {
      // A cut may remove its entire track. Restore that channel at its old
      // position, keeping the original identity used by mix snapshots.
      tracks.splice(Math.max(doc.desktop ? 1 : 0, index), 0, { ...track, clips })
    } else {
      const target = tracks[slot]
      tracks[slot] = { ...target, clips: sorted([...target.clips, ...clips]) }
    }
  }
  const media = new Map(state.media)
  for (const [key, source] of clipboard.media) if (!media.has(key)) media.set(key, source)
  return checked({ ...doc, tracks }, media, ids)
}

type Change = Exclude<SelectionAction, 'paste' | 'paste-new' | 'copy' | 'cut'>
export function editClips(state: Snapshot, selection: Set<string>, change: Change, frame: number, grid: Grid): Result {
  const { doc, media } = state
  if (doc.tracks.some(t=>t.clips.some(c=>selection.has(c.id) && locked(c)))) throw Error(lockMessage)
  if (change === 'duplicate') {
    const clipboard = copyClips(state, selection)
    return pasteClips(state, clipboard, clipboard.end, false)
  }
  const { start } = collect(doc, selection)
  const pinned = change === 'split' || change === 'delete' ? pinnedTimeSources(doc) : undefined
  let delta = frame - start
  if (change === 'earlier' || change === 'later') {
    const dir = change === 'earlier' ? -1 : 1
    delta = grid.snap ? nextGridFrame(start, grid, dir, false) - start : dir * RATE / 100
  }
  let changed = false
  const tracks = doc.tracks.flatMap(track => {
    if (!track.clips.some(c => selection.has(c.id))) return [track]
    const clips = track.clips.flatMap(c => {
      if (!selection.has(c.id)) return [c]
      if (change === 'delete') { protectSource(doc,c.id,pinned); changed = true; return [] }
      if (change === 'split') {
        const length = frame - c.start
        if (length <= 0 || length >= c.length) return [c]
        protectSource(doc,c.id,pinned)
        changed = true
        return [{ ...c, length }, { ...sliceClip(c,length,c.length-length), id:uid() }]
      }
      const target = change === 'align-start' ? frame : change === 'align-end' ? frame - c.length : c.start + delta
      if (target !== c.start) changed = true
      return [at(c, target)]
    })
    return clips.length ? [{ ...track, clips: sorted(clips) }] : []
  })
  if (!changed) throw Error(change === 'split' ? 'Place the playhead inside at least one selected clip.' : 'The selection is already at this position.')
  return checked({ ...doc, tracks }, media, change === 'delete' ? [] : [...selection])
}

// A heal operation must be lossless. A boundary between repeats can look
// identical in the timeline but its source offset jumps back to the start.
export function healSplit({doc,media}:Snapshot,id:string):Result {
  const track=doc.tracks.find(t=>t.clips.some(c=>c.id===id))
  if(!track || doc.desktop?.trackId===track.id) throw Error('Choose an editable clip.')
  const left=track.clips.find(c=>c.id===id)!
  const pair=track.clips.filter(c=>c.start===left.start+left.length &&
    c.asset===left.asset && c.offset===left.offset+left.length)
  if(pair.length!==1) throw Error('Select the left half of a continuous split from the same recording.')
  const right=pair[0]
  if(locked(left)||locked(right)) throw Error(lockMessage)
  const pinned=pinnedTimeSources(doc)
  protectSource(doc,left.id,pinned)
  protectSource(doc,right.id,pinned)
  const projected=sliceClip(left,left.length,right.length)
  if(left.name!==right.name || left.groupId!==right.groupId ||
      JSON.stringify([projected.level,projected.processing,projected.pattern])!==
      JSON.stringify([right.level,right.processing,right.pattern]))
    throw Error('The clips have different fades, edits or group settings. Keep this split.')
  const merged={...left,length:left.length+right.length}
  const clips=track.clips.filter(c=>c!==right).map(c=>c===left?merged:c)
  return checked({...doc,tracks:doc.tracks.map(t=>t===track?{...t,clips}:t)},media,[id])
}

export function repeatSelection(state:Snapshot,selection:Set<string>,copies:number):Result {
  if(!Number.isInteger(copies)||copies<1||copies>32) throw Error('Choose 1–32 repeats.')
  if(state.doc.tracks.some(t=>t.clips.some(c=>selection.has(c.id)&&locked(c)))) throw Error(lockMessage)
  const picked=copyClips(state,selection)
  const count=state.doc.tracks.reduce((n,t)=>n+t.clips.length,0)+copies*selection.size
  if(count>512) throw Error('These repeats exceed the 512 clip limit.')
  const ids:string[]=[]
  let current=state
  for(let i=0;i<copies;i++){
    const result=pasteClips(current,picked,picked.end+i*(picked.end-picked.start),false)
    current=result.state
    ids.push(...result.ids)
  }
  return {state:current,ids}
}

import { getMouseBehaviorProfile, toMouseBehaviorPlatform } from '../../src/utils/mouseBehaviorProfiles'
import { normalizeMouseModifiers, resolveMouseModifierAction, type PointerModifierEventLike } from '../../src/utils/mouseModifierResolver'
import { getShortcutPlatform, type ShortcutPlatform } from '../../src/utils/platform'
import { type KeyboardShortcutProfileId } from '../../src/utils/shortcutProfiles'
import { resolveWheelGesture, type WheelEventLike, type WheelSubtarget } from '../../src/utils/wheelGestureResolver'
import type { Snapshot } from '../library'
import { locked, lockMessage, members } from './clipPolicy'
import { copyClips, editClips, moveClipsTo, pasteClips, type Clipboard } from './selection'
import type { Grid } from './grid'
import { parseMouse, wheelRules, type WheelMap } from './wheelBindings'

export type MouseProfile = KeyboardShortcutProfileId
export const mouseKey = 'openstudio.portable.mouse.v1'
export function readMouse(store?: Pick<Storage, 'getItem'>) {
  try {return parseMouse((store??localStorage).getItem(mouseKey))}
  catch {return parseMouse(null)}
}

export function pointerProfile(id: MouseProfile, system: ShortcutPlatform = getShortcutPlatform(), bindings:WheelMap={}) {
  const profile = getMouseBehaviorProfile(id, system)
  const platform = toMouseBehaviorPlatform(system)
  const options = {platform, profile:profile.modifiers}
  const wheel={...profile.wheel,rules:[...wheelRules(bindings),...profile.wheel.rules]}
  return {
    id, platform,
    wheel(event: WheelEventLike, subtarget: WheelSubtarget = 'clip', pageHeightPx?: number) {
      return resolveWheelGesture(event, {
        platform, subtarget, surface: subtarget === 'sidebar' ? 'tcp' : 'timeline',
        normalization: { pageHeightPx },
      }, wheel)
    },
    drag(event: PointerModifierEventLike) {
      return resolveMouseModifierAction(event, 'clip_drag', options)
    },
    trim(event: PointerModifierEventLike) {
      return resolveMouseModifierAction(event, 'clip_resize', options)
    },
    extend(event: PointerModifierEventLike) {
      // Selection is independent of a subsequent drag. Preserve Shift and
      // platform-primary click even for maps with no source-specific binding.
      const held = normalizeMouseModifiers(event, platform)
      return !held.altGraph && !held.alt && (held.primary || held.shift)
    },
    header(event: PointerModifierEventLike) {
      return resolveMouseModifierAction(event, 'track_header', options)
    },
  }
}
export type PointerProfile = ReturnType<typeof pointerProfile>

// A drop below the last existing track creates one new channel per
// selected source channel. Never infer creation from an invalid row index.
export type DragTarget=number|'new'

export function dragTargets(state:Snapshot,picked:Clipboard,rowDelta:DragTarget) {
  return picked.rows.map(({index}) => {
    if(rowDelta==='new') return null
    const row = state.doc.tracks[index + rowDelta]
    if (!row) throw Error('Keep every selected clip on a destination track.')
    return row.id
  })
}

export function dragSelection(state:Snapshot, selection:Set<string>, id:string, delta:number,
  copy:boolean, linked:boolean, grid:Grid, rowDelta:DragTarget=0) {
  const clips = members(state.doc, selection.has(id) ? [...selection] : [id], linked)
  if (!clips.length || !clips.some(c=>c.id===id)) throw Error('Select an available clip.')
  if (clips.some(locked)) throw Error(lockMessage)
  const ids = new Set(clips.map(c=>c.id))
  const destination = Math.min(...clips.map(c=>c.start)) + delta
  if (rowDelta !== 0) {
    const picked = copyClips(state, ids)
    const targets = dragTargets(state,picked,rowDelta)
    return copy ? pasteClips(state,picked,destination,targets) : moveClipsTo(state,picked,destination,targets)
  }
  return copy ? pasteClips(state,copyClips(state,ids),destination,false)
    : editClips(state,ids,'move',destination,grid)
}

export function gestureGuide(profile:PointerProfile) {
  const mac = profile.platform === 'macos'
  const rows: [string, string][] = []
  const primary = mac ? 'Cmd' : 'Ctrl'
  const alt = mac ? 'Option' : 'Alt'
  const chords: Array<[string,PointerModifierEventLike]> = [
    ['', {}], ['Shift', {shiftKey:true}], [primary, mac?{metaKey:true}:{ctrlKey:true}],
    [alt,{altKey:true}], [primary+' + Shift', mac?{metaKey:true,shiftKey:true}:{ctrlKey:true,shiftKey:true}],
    [alt+' + Shift',{altKey:true,shiftKey:true}],
  ]
  chords.push([primary+' + '+alt,mac?{metaKey:true,altKey:true}:{ctrlKey:true,altKey:true}])
  if (mac) chords.push(['Ctrl',{ctrlKey:true}], ['Ctrl + Option',{ctrlKey:true,altKey:true}])
  for (const [name,mods] of chords) {
    const wheel = profile.wheel({...mods,deltaY:100})
    const caption = wheel.operation === 'scroll' || wheel.operation === 'pan' ?
      (wheel.axis === 'horizontal' ? 'Scroll across time' : 'Scroll tracks') :
      wheel.target === 'timeline' && wheel.operation === 'zoom' ? 'Zoom at pointer' :
      wheel.target === 'track-height' && wheel.operation === 'resize' ? 'Resize tracks' :
      ['waveform-amplitude','waveform-scale'].includes(wheel.target) && wheel.operation === 'zoom' ? 'Scale hovered waveform' :
      !name && wheel.operation === 'native-scroll' ? 'Scroll tracks' : ''
    if (caption) rows.push([name ? name+' + wheel' : 'Wheel',caption])
    if (name && profile.header(mods)==='solo') rows.push([name+' + track name','Toggle solo'])
    const drag = profile.drag(mods)
    if (drag === 'slip') rows.push([name+' + drag','Slip audio inside fixed clip edges'])
    if (drag === 'copy') rows.push([name+' + drag','Copy to this or another track'])
    if (drag === 'bypass_snap') rows.push([name+' + drag','Move without snapping'])
    if (profile.trim(mods) === 'fine') rows.push([name+' + trim','Fine trim'])
  }
  return rows
}

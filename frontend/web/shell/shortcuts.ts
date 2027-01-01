import {
  canonicalizeShortcutEvent, formatShortcutForPlatform, getShortcutPlatform, normalizeShortcutBinding,
  shortcutBindingEventSignature, type ShortcutKeyEventLike, type ShortcutPlatform,
} from '../../src/utils/platform'
import {
  CLICK_ONLY_METRONOME_SHORTCUT, getProfileActionBindings, isKeyboardShortcutProfileId,
  type KeyboardShortcutProfileId,
} from '../../src/utils/shortcutProfiles'
import {
  isEditableShortcutTarget, isNonTextControlShortcutTarget, shouldPreserveNonTextControlShortcut,
} from '../../src/utils/shortcutContext'
import type { Session } from '../session'
import {
  parsePersistedCustomKeyboardProfiles, resolveCustomShortcutBindings, type PersistedCustomKeyboardProfiles,
} from '../../src/utils/customShortcutProfiles'
import { activeProfile, bindingId, keyboardStorageLimit, updateProfileKey } from './profileTransfer'

export type Profile = KeyboardShortcutProfileId
export type Preferences = {
  profile: Profile
  changes: Partial<Record<Profile, Record<string, string>>>
  saved?: PersistedCustomKeyboardProfiles
}
export const initial: Preferences = { profile: 'openstudio', changes: {} }
export const storageKey = 'openstudio.portable.keyboard.v1'

// Use the native registry IDs where the portable action has the same meaning.
// Keep the existing portable clipboard, nudge and selection keys as aliases.
// Desktop reuses M, S and Delete in the arrangement and track controls.
const trackBindings = new Set(['track.toggleSelectedMute','track.toggleSelectedSolo','track.toggleSelectedSoloSafe','track.deleteSelected'])
const defaults: Record<string, string[]> = {
  'track.toggleSelectedMute':['M'], 'track.toggleSelectedSolo':['S'], 'track.deleteSelected':['Delete'],
  'file.projectSettings':['Alt+Enter'], 'view.toggleUndoHistory':['Ctrl+Alt+Z'],
  'transport.play': ['Space'], 'transport.record': ['R', 'NumpadMultiply'],
  'transport.rewind': ['Home', '1'], 'portable.end': ['End'],
  'transport.metronome': ['K'], 'transport.metronomePractice': [CLICK_ONLY_METRONOME_SHORTCUT],
  'portable.tapTempo': ['T'], 'portable.pasteNew': ['Ctrl+Shift+V'],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z'], 'edit.selectAllClips': ['Ctrl+A', 'Ctrl+Shift+A'],
  'edit.muteClips':['U'],'edit.nudgeLeftFine':['Ctrl+Left'],'edit.nudgeRightFine':['Ctrl+Right'],
  'edit.groupClips':['Ctrl+G'], 'edit.ungroupClips':['Ctrl+Shift+G'],
  'edit.copy': ['Ctrl+C'], 'edit.cut': ['Ctrl+X'], 'edit.paste': ['Ctrl+V'],
  'edit.deselectAll': ['Esc'], 'edit.splitAtCursor': ['S'], 'edit.delete': ['Delete', 'Backspace'],
  'edit.duplicateClips': ['Ctrl+D'], 'edit.nudgeLeft': [','], 'edit.nudgeRight': ['.'],
  'tools.selectTool':['V'], 'tools.splitTool':['B'], 'tools.muteTool':['X'],
  'view.zoomToSelection':['Ctrl+Shift+E'], 'view.zoomToFit':['Ctrl+0'],
  'view.zoomIn': ['=', 'Shift++', 'NumpadAdd'], 'view.zoomOut': ['-', 'NumpadSubtract'],
  'insert.marker': ['M'], 'insert.markerNamed': ['Shift+M'], 'insert.regionFromSelection': ['Shift+R'],
  'view.toggleMixer': ['Ctrl+M'], 'view.commandPalette': ['Ctrl+Shift+P'],
  'view.clipProperties': ['F2'], 'help.contextualHelp': ['F1'],
  'portable.focusNext': ['F6'], 'portable.focusPrevious': ['Shift+F6'],
  'navigate.previousBoundary': ['['], 'navigate.nextBoundary': [']'],
}

// Do not take over tab navigation, browser reload/close, or IME input.
function usable(value: string, platform: ShortcutPlatform) {
  const key = normalizeShortcutBinding(value)
  if (!key || key.length > 56 || /[\u0000-\u001f\u007f]/.test(key) || key.includes('AltGraph') ||
      /(^|\+)(Tab|F5|F11|F12)$/.test(key) || key.includes('Code:') || key.includes('Key:')) return
  const signature = shortcutBindingEventSignature(key, platform)
  if (!signature || /^(?:Control|Meta)\+(?:Shift\+)?(?:R|W|N|T|L|Q)$/i.test(signature) ||
      /^(?:Alt\+F4|Alt\+(?:Left|Right))$/i.test(signature)) return
  return { key, signature }
}

export function loadKeys(store?: Pick<Storage,'getItem'>): Preferences {
  try {
    const raw = (store ?? localStorage).getItem(storageKey)
    if (!raw || raw.length > keyboardStorageLimit) return initial
    const data = JSON.parse(raw)
    if (!isKeyboardShortcutProfileId(data?.profile) || typeof data.changes !== 'object') return initial
    const changes: Preferences['changes'] = {}
    for (const [profile, map] of Object.entries(data.changes)) {
      if (!isKeyboardShortcutProfileId(profile) || !map || typeof map !== 'object' || Array.isArray(map)) continue
      const entries = Object.entries(map).filter(([id,value]) =>
        /^[a-z]+\.[a-zA-Z0-9._-]{1,128}$/.test(id) && typeof value === 'string' && value.length <= 56)
      changes[profile] = Object.fromEntries(entries)
    }
    const saved=parsePersistedCustomKeyboardProfiles(data.saved)
    if (!saved) return { profile: data.profile, changes }
    const selected=saved.profiles.find(p=>p.id===saved.activeProfileId)
    return { profile:selected?.baseProfileId??data.profile, changes, saved }
  } catch { return initial }
}

export function updateKey(settings: Preferences, id: string, key: string | undefined, platform=getShortcutPlatform()): Preferences {
  if (activeProfile(settings)) return updateProfileKey(settings,id,key,platform)
  const { profile, changes } = settings
  const map = { ...changes[profile] }
  if (key === undefined) delete map[id]
  else map[id] = key
  return { ...settings, changes: { ...changes, [profile]: map } }
}

export function resolveKeys(ids: string[], settings: Preferences, platform = getShortcutPlatform()) {
  const byKey = new Map<string, string>()
  const trackKeys = new Map<string, string>()
  const labels = new Map<string, string[]>()
  const changes = settings.changes[settings.profile] ?? {}
  const active = activeProfile(settings)
  const customIds = new Set<string>()
  const warnings:{id:string;key:string;owner?:string}[]=[]
  const requested = ids.map(id => {
    const value=changes[id]
    const custom=active ? resolveCustomShortcutBindings(active.bindings,bindingId(active.bindings,id),platform)
      : value===undefined ? undefined : value ? [value] : []
    if(custom!==undefined) customIds.add(id)
    const profile = getProfileActionBindings(settings.profile,id,platform)
    const keys = custom ?? profile ?? defaults[id] ?? []
    return { id, keys, priority: custom !== undefined ? 0 : profile ? 1 : 2 }
  })
  for (const { id, keys } of requested.sort((a,b) => a.priority - b.priority)) {
    for (const value of keys) {
      const binding = usable(value,platform)
      if (!binding) {
        if(customIds.has(id)) warnings.push({id,key:value})
        continue
      }
      const scope = trackBindings.has(id) ? trackKeys : byKey
      const owner=scope.get(binding.signature)
      if (owner) {
        if(owner!==id && (customIds.has(id) || customIds.has(owner)))
          warnings.push({id,key:formatShortcutForPlatform(binding.key,platform),owner})
        continue
      }
      scope.set(binding.signature,id)
      const existing = labels.get(id) ?? []
      existing.push(formatShortcutForPlatform(binding.key,platform))
      labels.set(id,existing)
    }
  }
  const display = (id: string) => labels.get(id)?.join(' / ') ?? ''
  const hint = (id: string, name: string) => display(id) ? name + ' (' + display(id) + ')' : name
  function owner(signature:string,track:boolean) {
    const global = byKey.get(signature)
    const local = track && trackKeys.get(signature)
    // Keep a user's explicit global override ahead of stock track bindings.
    if(local && (!global || !customIds.has(global) || customIds.has(local)))return local
    return global
  }
  function capture(event: ShortcutKeyEventLike, track=false) {
    if (event.repeat || event.isComposing || event.getModifierState?.('AltGraph')) return
    const key = canonicalizeShortcutEvent(event,platform,{modifierStyle:'physical'})
    if (!key) return
    const binding = usable(key,platform)
    if (binding) return { key:binding.key, label:formatShortcutForPlatform(binding.key,platform), id:owner(binding.signature,track) }
  }
  function match(event: ShortcutKeyEventLike,track=false) {
    const exact = capture(event,track)?.id
    // Earlier mobile builds accepted both Ctrl and Cmd for primary commands.
    if (!exact && platform === 'macos' && event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.repeat && !event.isComposing && !event.getModifierState?.('AltGraph')) {
      const key = canonicalizeShortcutEvent({key:event.key, code:event.code, metaKey:true,shiftKey:event.shiftKey},platform)
      const alternate = key && usable(key,platform)
      return alternate ? owner(alternate.signature,track) : undefined
    }
    return exact
  }
  return { display, hint, capture, match, warnings, customIds, isTrackKey:(id:string)=>trackBindings.has(id) }
}

export function ownsEditorKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      document.querySelector('dialog[open],[role="menu"]')) return false
  const path = event.composedPath()
  if(event.key==='F6' && !event.ctrlKey && !event.metaKey && !event.altKey &&
      event.target instanceof HTMLInputElement && event.target.type==='range')return true
  if (isEditableShortcutTarget(event.target,path) ||
      path.some(target=>target instanceof Element && target.matches('input,textarea,select,[contenteditable]'))) return false
  return !isNonTextControlShortcutTarget(event.target,path) || !shouldPreserveNonTextControlShortcut(event)
}

const availableClip = '.audio-clip:enabled:not([aria-disabled="true"])'
function focusable(node:HTMLElement) {
  return !node.closest('[inert],[aria-hidden="true"],[hidden]') && node.getClientRects().length>0
}

export function moveFocus(direction: 1|-1) {
  // The project strip and menu row are one keyboard area. Track controls
  // and clips are separate stops even when they belong to the same row.
  const selectors=['header','nav.tools','nav.custom-rail','.ruler','.track-row .track-head',
    availableClip,'.inspector','.transport','.mixer-dock']
  const nodes=selectors.flatMap(selector=>{
    const selected=selector==='.track-row .track-head' ?
      document.querySelector<HTMLElement>('.studio .track-row[data-track-selected="true"] .track-head') : undefined
    const root=selected??document.querySelector<HTMLElement>('.studio '+selector)
    if (!root || !focusable(root)) return []
    let first:HTMLElement|undefined
    if (selector===availableClip) {
      const find=(suffix:string)=>document.querySelector<HTMLElement>('.studio '+selector+suffix)
      first=[find('[data-primary]'),find('[data-marquee-id]'),root]
        .find((el):el is HTMLElement=>!!el && focusable(el))
    } else first=root.matches('.ruler') ? root :
      Array.from(root.querySelectorAll<HTMLElement>('button:enabled,select:enabled,input:enabled')).find(focusable)
    return first?[{selector,first}]:[]
  })
  if (!nodes.length) return
  const active = document.activeElement
  const here = nodes.findIndex(({selector})=>active?.closest('.studio '+selector) ||
    (selector==='header' && active?.closest('.studio .project-rail')))
  const index = here < 0 ? (direction===1 ? 0 : nodes.length-1) : (here+direction+nodes.length)%nodes.length
  const {selector,first}=nodes[index]
  // The clip's focus handler accounts for sticky headers on both axes.
  first.focus({preventScroll:selector===availableClip})
}

export function selectionSummary(doc:Session,selected:ReadonlySet<string>) {
  if (!selected.size) return 'No clips selected.'
  let muted=0, locked=0
  for (const track of doc.tracks) for (const clip of track.clips) if (selected.has(clip.id)) {
    if (clip.level?.muted) muted++
    if (clip.locked || track.id===doc.desktop?.trackId) locked++
  }
  return (selected.size===1?'1 clip selected.':selected.size+' clips selected.')+
    (muted?' '+muted+' muted.':'')+(locked?' '+locked+' locked.':'')
}

// Arrow keys explore clips without altering selection, playhead or history.
// DOM order is the paint order and can differ from the musical order.
export function adjacentClip(button: HTMLButtonElement, key: string) {
  const row = button.closest('.track-row')
  if (!row) return
  const clips = (parent: Element) => Array.from(parent.querySelectorAll<HTMLButtonElement>(availableClip)).filter(focusable)
  const start = (item: HTMLButtonElement) => Number(item.dataset.frame)
  if (key==='ArrowLeft' || key==='ArrowRight') {
    const items = clips(row).sort((a,b)=>start(a)-start(b))
    return items[items.indexOf(button)+(key==='ArrowLeft'?-1:1)]
  }
  const closest=(items:HTMLButtonElement[])=>items.reduce((a,b)=>
    Math.abs(start(a)-start(button))<=Math.abs(start(b)-start(button))?a:b)
  if(button.dataset.lane){
    const lane=Number(button.dataset.lane)+(key==='ArrowUp'?-1:1)
    const sameTrack=clips(row).filter(item=>Number(item.dataset.lane)===lane)
    if(sameTrack.length)return closest(sameTrack)
  }
  const sibling = key==='ArrowUp'?'previousElementSibling':'nextElementSibling'
  for (let other=row[sibling]; other; other=other[sibling]) {
    if (!other.matches('.track-row')) continue
    const items=clips(other)
    if (items.length) {
      const lanes=items.map(item=>Number(item.dataset.lane??1))
      const edge=key==='ArrowUp'?Math.max(...lanes):Math.min(...lanes)
      return closest(items.filter((_,i)=>lanes[i]===edge))
    }
  }
}

export function boundaries(doc:Session, frame:number, range?:{from:number;to:number}) {
  let previous: number | undefined, next: number | undefined
  function edge(at:number) {
    if (at<frame && (previous===undefined || previous<at)) previous=at
    if (at>frame && (next===undefined || next>at)) next=at
  }
  for(const t of doc.tracks) for(const c of t.clips) { edge(c.start); edge(c.start+c.length) }
  for(const m of doc.markers ?? []) { edge(m.from); if(m.to!==undefined) edge(m.to) }
  if(range) { edge(range.from); edge(range.to) }
  return { previous, next }
}

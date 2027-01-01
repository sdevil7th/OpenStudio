import {
  CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION, MAX_CUSTOM_KEYBOARD_PROFILES, MAX_CUSTOM_SHORTCUT_ACTIONS_PER_PROFILE,
  createCustomKeyboardProfileId, exportCustomKeyboardProfile, normalizeCustomShortcutMap,
  normalizeCustomProfileName, parseImportedCustomKeyboardProfile, removeCustomShortcutTarget,
  setCustomShortcutTargetBindings, type CustomKeyboardShortcutProfile, type CustomShortcutMap,
} from '../../src/utils/customShortcutProfiles'
import { getKeyboardShortcutProfile } from '../../src/utils/shortcutProfiles'
import type { ShortcutPlatform } from '../../src/utils/platform'
import type { Preferences, Profile } from './shortcuts'

export const profileFileLimit=1_000_000
export const keyboardStorageLimit=131072
type Named=CustomKeyboardShortcutProfile

// Verified against desktop's registered actions. Keep the allowlist small:
// full-profile export still preserves unrelated or vendor-specific commands,
// while the desktop copy must not depend on the native registry at runtime.
export const desktopActions=new Set([
  'edit.copy','edit.copyWithinSelection','edit.cut','edit.cutWithinSelection','edit.delete','edit.deleteWithinSelection',
  'edit.deselectAll','edit.duplicateClips','edit.groupClips','edit.insertSilence','edit.muteClips','edit.muteSelectedClips',
  'edit.nudgeLeft','edit.nudgeLeftFine','edit.nudgeRight','edit.nudgeRightFine','edit.paste','edit.quantizeToGrid',
  'edit.redo','edit.selectAllClips','edit.selectClipsInTimeSelection','edit.splitAtCursor','edit.splitAtSelection',
  'edit.toggleClipLock','edit.undo','edit.ungroupClips','edit.unmuteSelectedClips','file.importAudio','file.new',
  'file.projectSettings','help.contextualHelp','insert.marker','insert.markerNamed','insert.regionFromSelection',
  'navigate.nextBoundary','navigate.nextGridLine','navigate.previousBoundary','navigate.previousGridLine',
  'track.deleteSelected','track.toggleSelectedMute','track.toggleSelectedSolo','track.toggleSelectedSoloSafe','transport.metronome','transport.metronomePractice',
  'transport.metronomeSettings','transport.pause','transport.play','transport.record','transport.rewind','transport.stop',
  'view.clipProperties','view.commandPalette','view.workspaceNavigator','view.customActions','view.customToolbar','view.keyboardShortcuts',
  'view.regionMarkerManager','view.toggleMixer','view.toggleSnap','view.toggleUndoHistory','view.toolbarEditor',
  'view.verticalZoomIn','view.verticalZoomOut','view.zoomIn','view.zoomOut','view.zoomToFit','view.zoomToSelection',
  'options.tapTempo','view.autoScroll','clip.repeatSelected','clip.openSelectedInPianoRoll',
])
const aliases=new Map([
  ['portable.tapTempo','options.tapTempo'],['portable.follow','view.autoScroll'],
  ['portable.repeat','clip.repeatSelected'],['portable.editPattern','clip.openSelectedInPianoRoll'],
])

// Keep the original namespace of an imported action, including when changing
// a single platform. Never shadow the other OS or the shared target.
export function bindingId(bindings:CustomShortcutMap,id:string){
  const alias=aliases.get(id)
  return alias&&!Object.hasOwn(bindings,id)&&Object.hasOwn(bindings,alias)?alias:id
}

function checkAliases(bindings:CustomShortcutMap){
  for(const [id,alias] of aliases)if(Object.hasOwn(bindings,id)&&Object.hasOwn(bindings,alias))
    throw Error('This profile defines both '+id+' and '+alias+'. Keep one assignment before transferring it.')
}


export function activeProfile(state:Preferences) {
  return state.saved?.profiles.find(item=>item.id===state.saved?.activeProfileId)
}

export function profileName(state:Preferences) {
  return activeProfile(state)?.name ?? getKeyboardShortcutProfile(state.profile).name
}

function activate(state:Preferences, profiles:readonly Named[], selected?:Named, base=state.profile):Preferences {
  if(selected && Object.keys(selected.bindings).length>MAX_CUSTOM_SHORTCUT_ACTIONS_PER_PROFILE)
    throw Error('This profile already has 1,000 commands. Remove a platform override or choose another profile.')
  const next={...state,profile:selected?.baseProfileId??base,saved:{
    schemaVersion:CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION, activeProfileId:selected?.id??null, profiles,
  }}
  if (JSON.stringify(next).length>keyboardStorageLimit)
    throw Error('This shortcut collection is too large. Export and remove an unused profile first.')
  return next
}

export function chooseProfile(state:Preferences, base:Profile, id?:string) {
  if (!state.saved) return {...state,profile:base}
  const profiles=state.saved.profiles
  return activate(state,profiles,profiles.find(p=>p.id===id),base)
}

export function removeProfile(state:Preferences) {
  const active=activeProfile(state)
  return !active ? state : activate(state,state.saved!.profiles.filter(p=>p!==active))
}

function cleanName(title:string) {
  if (!title.replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim() || title.length>64 || /[\p{Cc}\p{Bidi_Control}]/u.test(title))
    throw Error('Enter a profile name of 1–64 characters.')
  return normalizeCustomProfileName(title)
}

function checkedName(state:Preferences, title:string, except?:Named) {
  const name=cleanName(title)
  if(state.saved?.profiles.some(p=>p!==except && p.name.toLowerCase()===name.toLowerCase()))
    throw Error('A profile already has this name. Choose a different name.')
  return name
}

function replace(state:Preferences, active:Named, next:Named) {
  return activate(state,state.saved!.profiles.map(p=>p===active?next:p),next)
}

export function renameProfile(state:Preferences,title:string) {
  const current=activeProfile(state)
  if(!current) throw Error('Choose a custom profile to rename.')
  return replace(state,current,{...current,name:checkedName(state,title,current),updatedAt:Date.now()})
}

// Only the active platform target changes. Shared bindings, other operating
// systems and commands that this editor cannot run must round-trip intact.
export function updateProfileKey(state:Preferences,id:string,key:string|undefined,platform:ShortcutPlatform) {
  const current=activeProfile(state)!
  id=bindingId(current.bindings,id)
  const bindings=key===undefined ? removeCustomShortcutTarget(current.bindings,id,platform)
    : setCustomShortcutTargetBindings(current.bindings,id,platform,key?[key]:[])
  return replace(state,current,{...current,bindings,updatedAt:Date.now()})
}

function snapshot(state:Preferences):Named {
  const active=activeProfile(state)
  if(active) return active
  const bindings=normalizeCustomShortcutMap(state.changes[state.profile]??{})
  if(!bindings) throw Error('Check the bindings before copying this profile.')
  const now=Date.now()
  return {id:createCustomKeyboardProfileId(),baseProfileId:state.profile,
    name:profileName(state),bindings,createdAt:now,updatedAt:now}
}

export function profileFile(state:Preferences) {
  return new Blob([exportCustomKeyboardProfile(snapshot(state))],{type:'application/json'})
}

export function desktopProfileCopy(state:Preferences){
  const source=snapshot(state)
  checkAliases(source.bindings)
  const bindings:CustomShortcutMap={}
  const omitted:string[]=[]
  const mapped:{id:string;target:string}[]=[]
  for(const [id,keys] of Object.entries(source.bindings)){
    const target=aliases.get(id)??id
    if(!desktopActions.has(target)){omitted.push(id);continue}
    if(id!==target)mapped.push({id,target})
    bindings[target]=keys
  }
  const file=new Blob([exportCustomKeyboardProfile({...source,bindings})],{type:'application/json'})
  return {file,omitted,mapped,count:Object.keys(bindings).length}
}

export async function readProfileFile(file:Blob){
  if(file.size>profileFileLimit)throw Error('Choose a profile up to 1 MB.')
  let text:string
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}
  catch{throw Error('Choose a readable UTF-8 keyboard profile.')}
  return readProfile(text)
}

export function copyProfile(state:Preferences,title:string,source=snapshot(state)) {
  const profiles=state.saved?.profiles??[]
  if(profiles.length>=MAX_CUSTOM_KEYBOARD_PROFILES)
    throw Error('The profile list is full. Export and remove an unused profile first.')
  const now=Date.now()
  const copy={...source,id:createCustomKeyboardProfileId(),name:checkedName(state,title),createdAt:now,updatedAt:now}
  return activate(state,[...profiles,copy],copy)
}

export function readProfile(text:string) {
  // The desktop parser validates the schema. Do not pass the smaller portable
  // action registry: unused actions must be preserved, never silently erased.
  const result=parseImportedCustomKeyboardProfile(text)
  if(!result.success) throw Error(result.error)
  cleanName(result.profile.name)
  checkAliases(result.profile.bindings)
  return result.profile
}

export function shortcutSheet(name:string, rows:{title:string;name:string;key:string}[]) {
  const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const body=rows.map(row=>'<tr><td>'+escape(row.title)+'</td><td>'+escape(row.name)+'</td><td>'+
    escape(row.key||'Unassigned')+'</td></tr>').join('')
  const html='<!doctype html><html lang="en"><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenStudio shortcuts</title>'+
    '<style>body{font:14px system-ui;margin:1rem}table{border-collapse:collapse;width:100%}td,th{padding:.32rem;text-align:left;border-bottom:1px solid #bbb;overflow-wrap:anywhere}tr{break-inside:avoid}</style>'+
    '<h1>OpenStudio shortcuts</h1><p>'+escape(name)+' · Web and mobile editor · Commands depend on focus and selection.</p>'+
    '<table><thead><tr><th>Menu</th><th>Command</th><th>Keys</th></tr></thead><tbody>'+body+'</tbody></table></html>'
  return new Blob([html],{type:'text/html'})
}

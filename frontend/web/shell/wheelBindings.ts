import type { WheelBehaviorRule, WheelModifierPredicate } from '../../src/utils/wheelGestureResolver'
import {isKeyboardShortcutProfileId,type KeyboardShortcutProfileId} from '../../src/utils/shortcutProfiles'

export const wheelActions={
  zoom:'Zoom at pointer', horizontal:'Scroll across time', vertical:'Scroll tracks',
  height:'Resize tracks', waveform:'Scale hovered waveform',
}
const chords={
  plain:{},shift:{shift:true},primary:{primary:true},alt:{alt:true},
  primaryShift:{primary:true,shift:true},altShift:{alt:true,shift:true},primaryAlt:{primary:true,alt:true},
} satisfies Record<string,WheelModifierPredicate>
export type WheelChord=keyof typeof chords
export type WheelAction=keyof typeof wheelActions
export type WheelMap=Partial<Record<WheelChord,WheelAction>>
export type MousePreferences={id:KeyboardShortcutProfileId;bindings:WheelMap}

export function wheelLabels(mac:boolean):Record<WheelChord,string> {
  const primary=mac?'Cmd':'Ctrl', alt=mac?'Option':'Alt'
  return {plain:'Wheel',shift:'Shift + wheel',primary:primary+' + wheel',alt:alt+' + wheel',
    primaryShift:primary+' + Shift + wheel',altShift:alt+' + Shift + wheel',primaryAlt:primary+' + '+alt+' + wheel'}
}
export function parseMouse(text:string|null):MousePreferences {
  const fallback:MousePreferences={id:'openstudio',bindings:{}}
  if(!text || text.length>1024) return fallback
  if(isKeyboardShortcutProfileId(text)) return {id:text,bindings:{}}
  try {
    const raw=JSON.parse(text)
    if(raw?.version!==1 || !isKeyboardShortcutProfileId(raw.id)) return fallback
    const bindings:WheelMap={}
    for(const [key,value] of Object.entries(raw.bindings)){
      if(Object.hasOwn(chords,key) && typeof value==='string' && Object.hasOwn(wheelActions,value))
        bindings[key as WheelChord]=value as WheelAction
    }
    return {id:raw.id,bindings}
  } catch {return fallback}
}
export function mouseValue({id,bindings}:MousePreferences) {
  return Object.keys(bindings).length?JSON.stringify({version:1,id,bindings}):id
}

// Match exact combinations before profile rules. The desktop resolver still
// owns pinch, native horizontal trackpad pan, normalization and platform keys.
export function wheelRules(bindings:WheelMap) {
  const rules:WheelBehaviorRule[]=[]
  for(const key of Object.keys(chords) as WheelChord[]){
    const action=bindings[key]
    if(!action) continue
    const rule:WheelBehaviorRule={
      id:'custom.'+key,surface:'timeline',
      modifiers:{primary:false,secondary:false,alt:false,shift:false,...chords[key]},
      operation:'scroll',target:'viewport',axis:'vertical',deltaSource:'y',anchor:'surface',
      preventDefault:true,stopPropagation:true,
    }
    if(action==='horizontal') rule.axis='horizontal'
    if(action==='zoom') Object.assign(rule,{operation:'zoom',target:'timeline',axis:'horizontal',anchor:'pointer'})
    if(action==='height') Object.assign(rule,{operation:'resize',target:'track-height'})
    if(action==='waveform') Object.assign(rule,{operation:'zoom',target:'waveform-amplitude',subtargets:['clip','track'],anchor:'hovered-track'})
    rules.push(rule)
  }
  return rules
}

import {checkDuck,type Duck} from './ducking'
import {checkAssistedMix,type AssistedMix} from '../src/utils/assistedStrip'
import {beforeBalanceName} from '../src/utils/mixProposal'
import {checkTone,type Tone} from './render/tone'
import type { Bus, Session, Track } from './session'
import { checkProcessing, type ChannelProcessing } from './channels'
import { groups, checkGroups } from './groups'

interface Channel extends ChannelProcessing {
  // Absent on legacy snapshots, null explicitly clears an assisted channel.
  assistedMix?:AssistedMix|null
  duck?:Duck
  id:string
  volume:number
  pan:number
  muted:boolean
  soloed:boolean
  soloSafe?:true
  bus?:number
  phase:boolean
  bypassAutomation:boolean
}
export interface MixSnapshot {
  tone?:Tone|null
  name:string
  master:number
  masterMuted:boolean
  masterMono:boolean
  tracks:Channel[]
  buses:Bus[]
}

function check(ok:unknown):asserts ok { if (!ok) throw Error('Invalid mixer snapshot.') }
function shape(item:unknown, keys:string[]):asserts item is Record<string,unknown> {
  check(item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).every(key => keys.includes(key)))
}
const level = (value:unknown, min = 0) => typeof value === 'number' && value >= min && value <= 1
const label = (name:unknown, bound:number) => typeof name==='string' && name.trim() && name.length<=bound && !/[\x00-\x1f\x7f]/.test(name)
export function checkSnapshots(items:unknown,protectedId?:string): asserts items is MixSnapshot[] {
  check(Array.isArray(items) && items.length <= 8)
  const names = new Set()
  for (const row of items) {
    shape(row,['name','master','masterMono','masterMuted','buses','tracks','tone'])
    if(row.tone!=null)checkTone(row.tone)
    check(label(row.name,48) && !names.has(row.name) && level(row.master) &&
      typeof row.masterMuted==='boolean' && typeof row.masterMono==='boolean')
    names.add(row.name)
    checkGroups(row.buses)
    check(Array.isArray(row.tracks) && row.tracks.length<=32)
    const ids = new Set()
    for (const channel of row.tracks) {
      shape(channel,['id','volume','pan','muted','soloed','soloSafe','phase','bypassAutomation','bus','inserts','sends','mainOff','assistedMix','duck'])
      check(channel.soloSafe===undefined || (channel.soloSafe===true && channel.id!==protectedId))
      if(channel.duck!==undefined){
        check(typeof channel.id==='string')
        checkDuck(channel.duck,channel.id)
      }
      if(channel.assistedMix!=null)checkAssistedMix(channel.assistedMix)
      checkProcessing({mainOff:channel.mainOff,bus:channel.bus,inserts:channel.inserts,sends:channel.sends})
      check(label(channel.id,512) && !ids.has(channel.id) && level(channel.volume) && level(channel.pan,-1))
      check(['muted','soloed','phase','bypassAutomation'].every(key => typeof channel[key]==='boolean'))
      check(channel.bus===undefined || (typeof channel.bus==='number' && Number.isInteger(channel.bus) &&
        channel.bus>=0 && channel.bus<4))
      ids.add(channel.id)
    }
  }
}

export function captureMix(doc: Session, name: string): Session {
  const row: MixSnapshot = {
    tone:doc.tone?structuredClone(doc.tone):null,
    name:name.trim(), master:doc.master ?? 1, masterMuted:!!doc.masterMuted, masterMono:!!doc.masterMono,
    buses:groups(doc).map(bus => ({...bus})),
    tracks:doc.tracks.map(t => ({
      ...(t.duck && {duck:{...t.duck}}), ...(t.mainOff && {mainOff:true}), ...(t.inserts && {inserts:{...t.inserts}}), ...(t.sends && {sends:t.sends.map(s=>({...s}))}),
      assistedMix:t.assistedMix?structuredClone(t.assistedMix):null,
      ...(t.soloSafe && {soloSafe:true as const}),
      id:t.id, volume:t.volume, pan:t.pan ?? 0, muted:t.muted, soloed:t.soloed,
      phase:!!t.phase, bypassAutomation:!!t.bypassAutomation, ...(t.bus!==undefined && {bus:t.bus}),
    })),
  }
  const snapshots = [...doc.snapshots ?? [],row]
  checkSnapshots(snapshots,doc.desktop?.trackId)
  return { ...doc, snapshots }
}

// Capture the saved channel levels and active master before this pass.
export function beforeBalance(doc:Session) {
  if((doc.snapshots?.length??0)>=8) return doc
  return captureMix(doc,beforeBalanceName(doc.snapshots))
}

export function recallMix(doc:Session, mix:MixSnapshot): Session {
  checkSnapshots([mix],doc.desktop?.trackId)
  const byId = new Map(mix.tracks.map(t => [t.id,t]))
  function recall(t:Track):Track {
    const saved = byId.get(t.id)
    if (!saved) return t
    if ((saved.duck||saved.assistedMix) && t.id===doc.desktop?.trackId) throw Error('The desktop print is locked.')
    const assistedMix='assistedMix' in saved?structuredClone(saved.assistedMix??undefined):t.assistedMix
    // Legacy snapshots predate Solo Safe. Restore their original solo
    // isolation instead of leaving a newly exempted track audible.
    return {...t,soloSafe:undefined,duck:undefined,bus:undefined,mainOff:undefined,inserts:undefined,sends:undefined,...saved,assistedMix}
  }
  // Track order, edits, sources and actual envelope points are independent of
  // mix recall. Never resurrect a deleted channel or copy state by row number.
  return { ...doc, ...('tone' in mix?{tone:mix.tone?structuredClone(mix.tone):undefined}:{}),master:mix.master, masterMuted:mix.masterMuted, masterMono:mix.masterMono,
    buses:mix.buses.map(b => ({...b})), tracks:doc.tracks.map(recall) }
}

import {checkDuck} from './ducking'
import {checkLayout} from './shell/trackFolders'
import {checkAssistedMix} from '../src/utils/assistedStrip'
import {checkCues} from './shell/cues'
import {checkBank} from './instruments/padSchema'
import {chordMap} from './instruments/chordMap'
import { checkMeters } from './metronome/meterMap'
import { checkSendLines } from './sendAutomation'
import { checkGroups, mainOutput } from './groups'
import { checkProcessing } from './channels'
import { checkEditFlags } from './shell/clipPolicy'
import { readLevel } from './clipLevel'
import { checkSnapshots } from './mixSnapshots'
import { readPitch, type PitchRecipe } from './process/pitchRecipe'
import { readWarp, type WarpSource } from './warp/recipe'
import { processingMetadata } from './process/preset'
import { checkTempoMarkers } from './metronome/tempoMap'
import { isTempoIntent } from '../src/utils/importTempo'
import { validTempo } from './metronome/tempo'
import { readClick } from './metronome/preferences'
import { checkKey, FRAME_LIMIT, type Session, type Point } from './session'
import { checkMarkers } from './shell/markers'
import { validatePattern, type Pattern } from './instruments/pattern'
import { pack, unpack } from './instruments/recipe'

// Optional ZIP sibling. The desktop reader receives ordinary audio tracks and no invented project fields.
import {checkTone} from './render/tone'
// Splitting and duplicating clips must not repeat a full source recipe for
// every slice. Object identity alone is lost after saving and reopening.
function recipeBank<T>(read:(raw:unknown)=>T) {
  const entries:T[]=[], keys=new Map<string,number>()
  function index(recipe:T) {
    const key=JSON.stringify(read(recipe))
    const known=keys.get(key)
    if (known!==undefined) return known
    keys.set(key,entries.length)
    return entries.push(recipe)-1
  }
  return {entries,index}
}

export function extras(doc: Session) {
  const bank: ReturnType<typeof pack>[] = []
  const indices = new Map<string, number>()
  const {entries:pitchBank,index:pitchIndex}=recipeBank(readPitch)
  const {entries:warpBank,index:warpIndex}=recipeBank(readWarp)
  function index(pattern: Pattern) {
    // Compare validated content. Two slices can have identical source audio
    // but different recipes. Object identity is also lost across storage.
    const entry = pack(validatePattern(pattern))
    const key = JSON.stringify(entry)
    const existing = indices.get(key)
    if (existing !== undefined) return existing
    indices.set(key, bank.length)
    return bank.push(entry) - 1
  }
  const groupSolo=doc.buses?.some(b=>b.soloed)
  const tracks = doc.tracks.filter(t => groupSolo || t.duck || t.spacer || t.folderPath || t.assistedMix || t.recordSafe || t.soloSafe || t.layers || t.mainOff || t.sendLines || t.sends || t.inserts || t.takeGroup || t.bus !== undefined || t.pan !== undefined || t.panLine || t.phase || t.bypassAutomation || t.automation || t.clips.some(c => c.warpSource || c.pattern || c.processing || c.level || c.groupId || c.locked))
    .map(t => ({
      id: t.id,
      ...(t.duck && {duck:{...t.duck}}),
      ...(t.folderPath && {folderPath:t.folderPath.slice()}),
      ...(t.spacer && {spacer:true}),
      ...(t.recordSafe && {recordSafe:true}),
      ...(t.soloSafe && {soloSafe:true}),
      ...(t.assistedMix && {assistedMix:t.assistedMix}),
      ...(t.layers && {layers:true}),
      ...(t.inserts && {inserts:t.inserts}),
      ...(t.sends && {sends:t.sends}),
      ...(t.sendLines && {sendLines:t.sendLines}),
      ...(t.takeGroup && {takeGroup:t.takeGroup}),
      ...(t.clips.some(c=>c.groupId || c.locked) && {edits:t.clips.map(c=>
        c.groupId || c.locked ? {id:c.id,...(c.groupId && {groupId:c.groupId}),...(c.locked && {locked:true})} : null)}),
      ...(t.clips.some(c=>c.warpSource) && {warpSources:t.clips.map(c=>c.warpSource ? warpIndex(c.warpSource) : null)}),
      ...(t.clips.some(c=>c.level) && {levels:t.clips.map(c=>c.level ?? null)}),
      ...(t.bus !== undefined && {bus:t.bus}),
      ...(t.mainOff && {mainOff:true}),
      ...((t.bus !== undefined || t.mainOff || groupSolo) && {channelVolume:t.volume, channelMute:t.muted}),
      ...(t.pan !== undefined && { pan: t.pan }),
      ...(t.phase && { phase:true }),
      ...(t.bypassAutomation && { bypassAutomation:true }),
      ...(t.panLine?.length && { panLine:t.panLine }),
      ...(t.automation !== undefined && { automation: t.automation }),
      // One slot per clip in this ZIP's ordered track. Null denotes plain audio.
      patterns: t.clips.map(c => {
        const pattern = c.pattern ?? c.processing?.pattern
        return pattern ? index(pattern) : null
      }),
      ...(t.clips.some(c => c.processing) && { processing: t.clips.map(c => {
        if (!c.processing) return null
        const { dry, offset, name, preset, pitch } = c.processing
        return { ...processingMetadata({ dry, offset, name, preset }),
          ...('pitch' in c.processing && {pitchIndex:pitchIndex(pitch!)}) }
      }) }),
    }))
  const intent=doc.tempoIntent
  if (!intent && !doc.key && !doc.countIn && !doc.tone && !doc.cues?.length && !doc.pads && !doc.chords && !doc.meterMarkers?.length && !doc.tempoMarkers?.length && !doc.notes && !tracks.length && !doc.markers?.length && !doc.masterMono && !doc.masterMuted && !doc.snapshots?.length && doc.buses === undefined && doc.master === undefined && doc.metronome === undefined && doc.click === undefined && doc.tempo === undefined) return
  return {
    version: 2, tracks, bank,
    ...(pitchBank.length && {pitchBank}),
    ...(warpBank.length && {warpBank}),
    ...(doc.cues?.length && {cues:doc.cues}),
    ...(doc.pads && {pads:doc.pads}),
    ...(doc.chords && {chords:chordMap(doc.chords)}),
    ...(doc.notes && {notes:doc.notes}),
    ...(doc.masterMuted && { masterMuted:true }),
    ...(doc.key && {key:doc.key}),
    ...(doc.countIn && {countIn:doc.countIn}),
    ...(doc.tone && {tone:doc.tone}),
    ...(doc.masterMono && { masterMono:true }),
    ...(doc.meterMarkers?.length && {meterMarkers:doc.meterMarkers}),
    ...(doc.tempoMarkers?.length && { tempoMarkers:doc.tempoMarkers }),
    ...(doc.markers?.length && { markers:doc.markers }),
    ...(doc.snapshots?.length && { snapshots:doc.snapshots }),
    ...(doc.buses !== undefined && { buses: doc.buses.map(b=>({...b})) }),
    ...(doc.master !== undefined && { master: doc.master }),
    ...(doc.metronome !== undefined && { metronome: readClick(doc.metronome) }),
    ...(doc.click !== undefined && { click: doc.click }),
    ...(intent && {tempoIntent:intent}),
    ...(doc.tempo !== undefined && { tempo: doc.tempo }),
  }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or unsupported Studio settings.')
}
function fields(v: unknown, keys: string[]): asserts v is Record<string, unknown> {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => keys.includes(k)))
}

export function restoreSettings(doc: Session, value: unknown) {
  fields(value, ['version','countIn','key','tone','cues','pads','chords','notes','master','masterMuted','masterMono','snapshots','markers','click','metronome','tempo','tempoIntent','meterMarkers','tempoMarkers','tracks','bank','buses','pitchBank','warpBank'])
  check(Array.isArray(value.tracks) && value.tracks.length <= doc.tracks.length)
  let bank: Pattern[] = []
  if (value.version === 2) {
    check(Array.isArray(value.bank) && value.bank.length <= 512)
    bank = value.bank.map(unpack)
    check(new Set(bank.map(pattern => JSON.stringify(pattern))).size === bank.length)
  } else check(value.version === 1 && !('bank' in value))
  let warpBank:WarpSource[]=[]
  const usedWarp=new Set<number>()
  if ('warpBank' in value) {
    check(value.version===2 && Array.isArray(value.warpBank) && value.warpBank.length>0 && value.warpBank.length<=512)
    warpBank=Array.from(value.warpBank,readWarp)
    check(new Set(warpBank.map(item=>JSON.stringify(item))).size===warpBank.length)
  }
  let pitchBank:PitchRecipe[]=[]
  const usedPitch = new Set<number>()
  if ('pitchBank' in value) {
    check(value.version===2 && Array.isArray(value.pitchBank) && value.pitchBank.length>0 && value.pitchBank.length<=512)
    pitchBank=Array.from(value.pitchBank,readPitch)
    check(new Set(pitchBank.map(item=>JSON.stringify(item))).size===pitchBank.length)
  }
  const used = new Set<number>()
  const next = { ...doc, tracks: doc.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c })) })) }
  if ('key' in value) {
    check(value.version===2)
    checkKey(value.key)
    next.key={...value.key}
  }
  if ('countIn' in value) {
    check(value.version===2 && (value.countIn===1||value.countIn===2))
    next.countIn=value.countIn
  }
  if ('tone' in value) {
    check(value.version===2)
    checkTone(value.tone)
    next.tone={...value.tone}
  }
  if ('buses' in value) {
    check(value.version === 2)
    checkGroups(value.buses)
    next.buses = structuredClone(value.buses)
  }
  for (const flag of ['masterMuted','masterMono'] as const) if (flag in value) {
    check(value.version === 2 && typeof value[flag]==='boolean')
    next[flag] = value[flag]
  }
  if ('meterMarkers' in value) {
    check(value.version===2)
    checkMeters(value.meterMarkers,FRAME_LIMIT)
    next.meterMarkers=structuredClone(value.meterMarkers)
  }
  if ('tempoMarkers' in value) {
    check(value.version===2)
    checkTempoMarkers(value.tempoMarkers,FRAME_LIMIT)
    next.tempoMarkers = structuredClone(value.tempoMarkers)
  }
  if ('markers' in value) {
    check(value.version === 2)
    checkMarkers(value.markers, FRAME_LIMIT)
    next.markers = structuredClone(value.markers)
  }
  if ('snapshots' in value) {
    check(value.version === 2)
    checkSnapshots(value.snapshots,doc.desktop?.trackId)
    next.snapshots = structuredClone(value.snapshots)
  }
  if ('master' in value) { check(typeof value.master === 'number'); next.master = value.master }
  if ('cues' in value) {
    check(value.version===2)
    checkCues(value.cues)
    next.cues=structuredClone(value.cues)
  }
  if ('pads' in value) {
    check(value.version===2)
    checkBank(value.pads)
    next.pads=structuredClone(value.pads)
  }
  if ('chords' in value) {
    check(value.version===2)
    next.chords=chordMap(value.chords)
  }
  if ('notes' in value) {
    check(value.version===2 && typeof value.notes==='string' && value.notes.length<=4096 && !value.notes.includes('\0'))
    next.notes=value.notes
  }
  if ('tempoIntent' in value) { check(value.version===2&&isTempoIntent(value.tempoIntent)); next.tempoIntent=value.tempoIntent }
  if ('tempo' in value) { check(validTempo(value.tempo)); next.tempo = value.tempo }
  if ('metronome' in value) {
    check(value.version === 2)
    next.metronome = structuredClone(readClick(value.metronome))
  }
  if ('click' in value) { check(typeof value.click === 'boolean'); next.click = value.click }
  const seen = new Set<string>()
  for (const settings of value.tracks) {
    fields(settings, ['id','duck','folderPath','spacer','recordSafe','soloSafe','assistedMix','layers','edits','sends','inserts','sendLines','mainOff','takeGroup','levels','warpSources','pan','panLine','phase','bypassAutomation','automation','patterns','processing','bus','channelVolume','channelMute'])
    const t = next.tracks.find(t => t.id === settings.id)
    check(t && !seen.has(t.id) && Array.isArray(settings.patterns) && settings.patterns.length <= t.clips.length)
    seen.add(t.id)
    if('duck' in settings){
      check(value.version===2 && t.id!==doc.desktop?.trackId)
      checkDuck(settings.duck,t.id)
      t.duck={...settings.duck}
    }
    if ('folderPath' in settings || 'spacer' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId)
      checkLayout(settings,false)
      if ('folderPath' in settings) {
        check(Array.isArray(settings.folderPath))
        t.folderPath=settings.folderPath.slice()
      }
      if ('spacer' in settings) {
        check(settings.spacer===true)
        t.spacer=true
      }
    }
    if ('assistedMix' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId)
      checkAssistedMix(settings.assistedMix)
      t.assistedMix=structuredClone(settings.assistedMix)
    }
    if ('recordSafe' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && settings.recordSafe===true)
      t.recordSafe=true
    }
    if ('soloSafe' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && settings.soloSafe===true)
      t.soloSafe=true
    }
    if ('layers' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && settings.layers===true)
      t.layers=true
    }
    if ('takeGroup' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && typeof settings.takeGroup==='string' &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(settings.takeGroup))
      t.takeGroup=settings.takeGroup
    }
    if ('edits' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && Array.isArray(settings.edits) && settings.edits.length===t.clips.length)
      for (const [i,entry] of settings.edits.entries()) {
        if (entry===null) continue
        fields(entry,['id','groupId','locked'])
        check(entry.id===t.clips[i].id && ('groupId' in entry || 'locked' in entry))
        const clip={...t.clips[i],...entry}
        checkEditFlags(clip,false)
        t.clips[i]=clip
      }
    }
    if ('warpSources' in settings) {
      const sources=settings.warpSources
      check(value.version===2 && t.id!==doc.desktop?.trackId && Array.isArray(sources) && sources.length===t.clips.length)
      for (const [i,index] of sources.entries()) {
        if(index===null) continue
        check(Number.isSafeInteger(index) && index>=0 && index<warpBank.length)
        t.clips[i].warpSource=warpBank[index]
        usedWarp.add(index)
      }
    }
    if ('levels' in settings) {
      check(value.version===2 && t.id!==doc.desktop?.trackId && Array.isArray(settings.levels) && settings.levels.length===t.clips.length)
      for (const [i,level] of settings.levels.entries())
        if (level!==null) t.clips[i].level=readLevel(level,t.clips[i].length,FRAME_LIMIT)
    }
    if ('bus' in settings) {
      const bus = settings.bus
      check(value.version === 2 && !!next.buses && typeof bus === 'number' && Number.isInteger(bus) && bus >= 0 && bus < 4)
      t.bus = bus
    }
    if ('inserts' in settings || 'sends' in settings) {
      check(value.version===2)
      checkProcessing({bus:t.bus,sends:settings.sends,inserts:settings.inserts},!!next.buses)
      if ('inserts' in settings) t.inserts=structuredClone(settings.inserts) as typeof t.inserts
      if ('sends' in settings) t.sends=structuredClone(settings.sends) as typeof t.sends
    }
    if ('sendLines' in settings) {
      check(value.version===2)
      checkSendLines(settings.sendLines,FRAME_LIMIT)
      t.sendLines=structuredClone(settings.sendLines)
    }
    if ('mainOff' in settings) {
      check(value.version===2 && settings.mainOff===true && 'channelVolume' in settings)
      t.mainOff=true
    }
    if ('channelVolume' in settings || 'channelMute' in settings) {
      const {channelVolume,channelMute} = settings
      check((t.bus !== undefined || t.mainOff || next.buses?.some(b=>b.soloed)) && typeof channelMute === 'boolean' && typeof channelVolume === 'number' &&
        Number.isFinite(channelVolume) && channelVolume >= 0 && channelVolume <= 1)
      const output=mainOutput(next,{...t,volume:channelVolume,muted:channelMute})
      check(t.volume === output.volume && t.muted === output.muted)
      t.volume = channelVolume
      t.muted = channelMute
    }
    if ('pan' in settings) { check(typeof settings.pan === 'number'); t.pan = settings.pan }
    for (const flag of ['phase','bypassAutomation'] as const) if (flag in settings) {
      check(value.version === 2 && typeof settings[flag]==='boolean')
      t[flag] = settings[flag]
    }
    if ('panLine' in settings) {
      check(value.version===2 && Array.isArray(settings.panLine) && settings.panLine.length<=128)
      for (const point of settings.panLine) fields(point, ['frame','gain'])
      t.panLine = settings.panLine as Point[]
    }
    if ('automation' in settings) {
      check(Array.isArray(settings.automation))
      for (const point of settings.automation) fields(point, ['frame', 'gain'])
      t.automation = settings.automation as Point[]
    }
    if ('processing' in settings) check(value.version === 2)
    if (value.version === 2) {
      check(settings.patterns.length === t.clips.length)
      for (const [i, index] of settings.patterns.entries()) {
        if (index === null) continue
        check(Number.isSafeInteger(index) && index >= 0 && index < bank.length)
        check(!t.clips[i].pattern && t.id !== doc.desktop?.trackId)
        used.add(index)
        t.clips[i].pattern = structuredClone(bank[index])
      }
      if ('processing' in settings) {
        check(Array.isArray(settings.processing) && settings.processing.length === t.clips.length)
        for (const [i, value] of settings.processing.entries()) {
          if (value === null) continue
          const c = t.clips[i]
          check(!c.processing && t.id !== doc.desktop?.trackId)
          fields(value,['dry','offset','name','preset','pitchIndex'])
          const {pitchIndex,...rack}=value
          if ('pitchIndex' in value) {
            check(typeof pitchIndex==='number' && Number.isSafeInteger(pitchIndex) && pitchIndex>=0 && pitchIndex<pitchBank.length)
            rack.pitch=pitchBank[pitchIndex]
            usedPitch.add(pitchIndex)
          }
          c.processing = { ...processingMetadata(rack), ...(c.pattern && { pattern:c.pattern }) }
          delete c.pattern
        }
      }
      continue
    }
    // Version 1 stored full note lists alongside explicit clip IDs.
    for (const data of settings.patterns) {
      fields(data, ['id','pattern'])
      const clip = t.clips.find(c => c.id === data.id)
      check(clip && !clip.pattern && t.id !== doc.desktop?.trackId)
      clip.pattern = validatePattern(data.pattern)
    }
  }
  check(used.size === bank.length && usedPitch.size===pitchBank.length && usedWarp.size===warpBank.length)
  Object.assign(doc, next)
}

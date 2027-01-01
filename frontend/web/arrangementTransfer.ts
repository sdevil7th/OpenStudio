import type {PortableProject} from '../src/platform/project/portableProject'
import {isTempoIntent} from '../src/utils/importTempo'
import {checkFinish} from '../src/utils/masterFinish'
import {checkAssistedMix} from '../src/utils/assistedStrip'
import {readLevel} from './clipLevel'
import {validSignature} from './metronome/meterMap'
import {defaults,setMeter} from './metronome/preferences'
import {validTempo} from './metronome/tempo'
import {checkTempoMarkers,TEMPO_LIMIT} from './metronome/tempoMap'
import {checkTone,defaultTone} from './render/tone'
import {extras,restoreSettings} from './settings'
import {FRAME_LIMIT,RATE,TRACK_LIMIT,type Session,type Track} from './session'

const unsupported='Unsupported desktop arrangement. Use the editable ZIP or a collected desktop project with a full stereo print.'
function check(ok:unknown):asserts ok { if(!ok) throw Error(unsupported) }
function fields(raw:unknown,keys:string[]):asserts raw is Record<string,unknown>{
  check(!!raw && typeof raw==='object' && !Array.isArray(raw) && Object.keys(raw).every(key=>keys.includes(key)))
}

// The same timing contract applies to a standalone copy and a monitoring print.
// Never add the printed master's processing to the monitoring track.
export function desktopGrid(data:PortableProject['data'],strict:boolean){
  const grid:Pick<Session,'tempo'|'tempoIntent'|'metronome'|'tempoMarkers'>={}
  if(data.tempo!==undefined){
    check(validTempo(data.tempo))
    grid.tempo=data.tempo
  }
  if(data.tempoIntent!==undefined && strict){
    check(isTempoIntent(data.tempoIntent))
    grid.tempoIntent=data.tempoIntent
  } else if(!strict && grid.tempo!==undefined) grid.tempoIntent='inherited'
  if(data.timeSignature!==undefined){
    const meter=data.timeSignature
    fields(meter,['numerator','denominator'])
    const {numerator,denominator}=meter
    check(typeof numerator==='number'&&typeof denominator==='number'&&validSignature({numerator,denominator}))
    grid.metronome=setMeter(defaults,numerator,denominator)
  }
  if(data.tempoMarkers!==undefined){
    check(Array.isArray(data.tempoMarkers)&&data.tempoMarkers.length<=TEMPO_LIMIT)
    const markers=data.tempoMarkers.map(marker=>{
      fields(marker,['id','time','tempo'])
      check(typeof marker.time==='number' && marker.time>=0)
      return {id:marker.id,frame:Math.round(marker.time*RATE),tempo:marker.tempo}
    })
    checkTempoMarkers(markers,FRAME_LIMIT)
    if(markers.length) grid.tempoMarkers=markers
  }
  return grid
}

// Preserve the active portable mixer for reopening the original ZIP. Source
// recipes, dry files, custom click sounds, history, notes and snapshots stay
// in the private editable backup. Desktop ignores this optional extension.
export function arrangementMix(doc:Session){
  const tracks=doc.tracks.map(t=>({
    id:t.id,name:t.name,color:t.color,muted:t.muted,soloed:t.soloed,volume:t.volume,
    duck:t.duck,folderPath:t.folderPath,spacer:t.spacer,takeGroup:t.takeGroup,layers:t.layers,bus:t.bus,mainOff:t.mainOff,sendLines:t.sendLines,sends:t.sends,
    inserts:t.inserts,automation:t.automation,panLine:t.panLine,bypassAutomation:t.bypassAutomation,
    clips:t.clips.map(({id,name,asset,start,offset,length,level})=>({
      id,name,asset,start,offset,length,level:level&&readLevel(level,length,FRAME_LIMIT)
    }))
  }))
  return extras({id:doc.id,name:doc.name,tracks,buses:doc.buses,tone:doc.tone,meterMarkers:doc.meterMarkers})
}

function restoreMix(doc:Session,mix:unknown){
  fields(mix,['version','tracks','bank','meterMarkers','tone','buses'])
  check(mix.version===2 && Array.isArray(mix.bank) && !mix.bank.length &&
    Array.isArray(mix.tracks) && mix.tracks.length<=doc.tracks.length)
  for(const track of mix.tracks){
    fields(track,['id','duck','folderPath','spacer','takeGroup','layers','mainOff','sendLines','sends','inserts','automation','panLine',
      'bypassAutomation','levels','bus','channelVolume','channelMute','patterns'])
  }
  restoreSettings(doc,mix)
}

function frames(time:unknown){
  check(typeof time==='number' && Number.isFinite(time) && time>=0 && time<=FRAME_LIMIT/RATE)
  return Math.round(time*RATE)
}

// Only used with the exact desktop projection comparison in archive.ts.
// No object from the desktop descriptor is spread into editable state.
export function arrangementSession(data:PortableProject['data'],asset:(path:string)=>string):Session {
  check(data.projectSampleRate===RATE&&typeof data.projectPersistentId==='string'&&typeof data.projectName==='string')
  check(data.tracks.length<=TRACK_LIMIT&&typeof data.masterVolume==='number'&&typeof data.masterMono==='boolean'&&
    typeof data.isMasterMuted==='boolean')
  let count=0
  const tracks:Track[]=data.tracks.map(t=>{
    check(typeof t.name==='string'&&typeof t.color==='string'&&typeof t.muted==='boolean'&&typeof t.soloed==='boolean'&&
      typeof t.pan==='number'&&typeof t.volume==='number'&&Array.isArray(t.clips))
    check(t.soloSafe===undefined||t.soloSafe===true)
    if(t.assistedMix!==undefined) checkAssistedMix(t.assistedMix)
    return {id:t.id,name:t.name,color:t.color,muted:t.muted,soloed:t.soloed,volume:t.volume,
      pan:t.pan,...(t.phaseInverted===true&&{phase:true}),...(t.recordSafe===true&&{recordSafe:true as const}),
      ...(t.soloSafe&&{soloSafe:true as const}),
      ...(t.assistedMix&&{assistedMix:structuredClone(t.assistedMix)}),
      clips:t.clips.map(c=>{
        check(++count<=512 && typeof c.name==='string' && typeof c.filePath==='string')
        const length=frames(c.duration)
        // Earlier desktop ZIPs can represent unsliced fades without a mix extension.
        const level=data.studioMix===undefined && c.muted!==undefined?readLevel({
          muted:c.muted,gain:10**(Number(c.volumeDB)/20),skip:0,span:length,fadeIn:frames(c.fadeIn),
          fadeOut:frames(c.fadeOut),fadeInShape:c.fadeInShape,fadeOutShape:c.fadeOutShape
        },length,FRAME_LIMIT):undefined
        check(c.locked===undefined || c.locked===true)
        check(c.groupId===undefined || typeof c.groupId==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(c.groupId))
        return {id:c.id,name:c.name,asset:asset(c.filePath),start:frames(c.startTime),offset:frames(c.offset),
          ...(c.locked && {locked:true}),...(c.groupId && {groupId:c.groupId}),
          length,...(level&&{level})}
      })}
  })
  check(count)
  const doc:Session={id:data.projectPersistentId,name:data.projectName,tracks,...desktopGrid(data,true),
    master:data.masterVolume,masterMono:data.masterMono,masterMuted:data.isMasterMuted}
  if(data.masterFinish!==undefined) {
    checkFinish(data.masterFinish)
    doc.tone={...defaultTone,style:'Neutral',bypass:data.masterFinish.bypass,
      finish:{...data.masterFinish,bypass:false}}
  }
  if(data.studioMix!==undefined) restoreMix(doc,data.studioMix)
  if(doc.tone) checkTone(doc.tone)
  return doc
}

import { readPortableProject, type PortableProject } from '../src/platform/project/portableProject'
import {cc as controlCC,controlLanes,defaults as controlDefaults} from './instruments/controllerLanes'
import {performed} from './instruments/drumTiming'
import { localStep } from './instruments/pattern'
import { RATE, type Clip, type Session, type Track } from './session'
import { audibleTrack } from './groups'
import {styles} from '../src/utils/masterFinish'
import {savedAutomationAddress} from '../src/utils/savedAutomationAddress'

export interface NativeMap {
  original:File
  hash:string
  requireBackups?:boolean
  muteAll?:boolean
  routes:{source:string;destination:string;backup?:string
    // Ephemeral approval bound to the exact source revision and destination.
    notesOnly?:{source:Track;destination:string}}[]
}

type Kind='clips'|'midiClips'
type Header=PortableProject['data']['tracks'][number]
type Target={id:string;match?:string;name:string;chain:string;channel:string;reason?:string;warning?:string;plain?:boolean;kind?:Kind;at?:number}

function label(value:unknown) {
  if (typeof value!=='string') return ''
  const start=Math.max(value.lastIndexOf('/'),value.lastIndexOf('\\'))+1
  return value.slice(start,start+80).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'')
}

// Only inspect typed plug-in references. Presets and arbitrary saved strings
// must stay opaque, including strings that happen to mention Audio Units.
function audioUnit(path:unknown){
  return typeof path==='string' && /^AudioUnit:/i.test(path)
}

function chain(data:Readonly<Record<string,unknown>>,prefix:string) {
  const paths=data[prefix+'FXPaths'], bypass=data[prefix+'FXBypassed']
  if (!Array.isArray(paths) || !paths.length) return ''
  const names=paths.slice(0,32).map((s,i)=>
    (label(s)||'Plug-in')+(Array.isArray(bypass) && bypass[i]===true?' (bypassed)':''))
  if (paths.length>names.length) names.push('…')
  return names.join(' → ')
}

// Match the saved desktop stage plan: pending slots precede the live
// snapshot and supersede its copy of the same automation key. This is
// display only. Neither the vendor payload nor the key belongs in the UI.
function stage(data:PortableProject['data'],name:'master'|'monitor',onUnit:()=>void) {
  const stages=data.unavailableFXStages
  const saved=data[name+'FXStageState']
  const pending=stages && typeof stages==='object' ? (stages as Record<string,unknown>)[name] : undefined
  const retry=Array.isArray(pending)?pending:[]
  const large=retry.length>128 || Array.isArray(saved) && saved.length>128
  const slots:string[]=[]
  const unavailable=new Set<string>()
  function add(value:unknown,failed:boolean) {
    const item=(value&&typeof value==='object'?value:{}) as Record<string,unknown>
    if(typeof item.automationKey==='string' && item.automationKey){
      if(failed)unavailable.add(item.automationKey)
      else if(unavailable.has(item.automationKey))return
    }
    // Keep checking effective dependencies even after the label limit.
    if(audioUnit(item.pluginPath))onUnit()
    if(large || slots.length>=33)return
    const status=[failed?'unavailable':'',item.bypassed===true?'bypassed':'',
      !item.state?'no saved state':''].filter(Boolean)
    slots.push((slots.length+1)+' · '+(label(item.pluginPath)||'Plug-in')+
      (status.length?' ('+status.join(', ')+')':''))
  }
  for(const slot of retry)add(slot,true)
  if(Array.isArray(saved))for(const slot of saved)add(slot,false)
  else if(saved==null && name==='master' && Array.isArray(data.masterFXPaths)){
    // The native loader has no legacy bypass restoration on this path.
    const states=data.masterFXStates
    if(data.masterFXPaths.some(audioUnit))onUnit()
    for(const [i,pluginPath] of data.masterFXPaths.slice(0,33).entries())
      add({pluginPath,state:Array.isArray(states)?states[i]:''},false)
  }
  if(large)return 'Large FX stage · inspect on desktop'
  if(slots.length>32)slots.splice(32,slots.length,'…')
  return slots.join(' → ')
}

function missingSlots(track:Header) {
  const labels:string[]=[]
  if(Array.isArray(track.unavailableFX)) {
    for(const slot of track.unavailableFX.slice(0,8)) {
      if(!slot || (slot.chain!=='track'&&slot.chain!=='input'))continue
      const index=slot.originalIndex
      // Match desktop's validateUnavailableFXSlots bound for both chains.
      const position=Number.isInteger(index)&&index>=0&&index<512?' '+(index+1):''
      labels.push((slot.chain==='input'?'Input':'Insert')+position+' · '+
        (label(slot.pluginPath)||'Plug-in')+(slot.state?'':' (no saved state)'))
    }
    if(track.unavailableFX.length>8)labels.push('…')
  }
  return labels.join(', ')
}

function noState(track:Header,stem:'input'|'track') {
  const paths=track[stem+'FXPaths'],states=track[stem+'FXStates'],bypassed=track[stem+'FXBypassed']
  if(!Array.isArray(paths))return ''
  const missing:number[]=[]
  for(let i=0;i<Math.min(paths.length,256);i++){
    if(paths[i] && !(Array.isArray(bypassed)&&bypassed[i]) &&
      !(Array.isArray(states)&&states[i]))missing.push(i+1)
  }
  return missing.length?'No saved state for '+(stem==='input'?'input':'insert')+' slot '+
    missing.slice(0,8).join(', ')+(missing.length>8?'…':'')+'. Check presets on desktop.':''
}

function channelLabel(track:Header){
  const first=track.outputStartChannel??0,count=track.outputChannelCount??2
  if(typeof first!=='number'||!Number.isInteger(first)||first<0||first>1023||
    typeof count!=='number'||!Number.isInteger(count)||count<1||count>64)return 'Check desktop outputs'
  return count===1?'Output '+(first+1)+' · Mono':'Outputs '+(first+1)+'–'+(first+count)
}

// Work only on parsed, bounded descriptors. Index direct fields of top-level
// tracks. Nested plug-in text, escaped quotes and integer spellings stay opaque.
function slots(json:string) {
  const result:Partial<Record<Kind,number>>[]=[]
  let depth=0, tracks=false
  const keys=new Set<string>()
  for (let i=0;i<json.length;i++) {
    const c=json[i]
    if (c==='"') {
      const first=i
      while (++i<json.length && json[i]!=='"') if (json[i]==='\\') i++
      if (depth!==1 && !(depth===3 && tracks)) continue
      let j=i+1
      while (/\s/.test(json[j])) j++
      if (json[j]!==':') continue
      const key=JSON.parse(json.slice(first,i+1))
      while (/\s/.test(json[++j])) { /* skip space before value */ }
      if (depth===1) {
        if (key==='tracks') tracks=true
        continue
      }
      if (keys.has(key)) throw Error('Duplicate field in desktop track.')
      keys.add(key)
      if ((key==='clips'||key==='midiClips') && json[j]==='[') result[result.length-1][key as Kind]=j+1
    } else if (c==='{'||c==='[') {
      if (depth===2 && tracks) { result.push({}); keys.clear() }
      depth++
    } else if (c==='}'||c===']') {
      if (--depth===1) tracks=false
    }
  }
  return result
}

function slot(track:Header,fields:Partial<Record<Kind,number>>):Pick<Target,'reason'|'kind'|'at'> {
  if(track.isFolder) return {reason:'Folder track'}
  // Desktop permits only linked video material on this owner, even when
  // its current list is empty. Ordinary audio would invalidate the file.
  if(track.linkedVideoOwner) return {reason:'Reserved for linked video. Use a separate audio track.'}
  if(track.locked || track.isLocked || track.frozen) return {reason:'Unlock or unfreeze on desktop'}
  if(track.armed || track.monitorEnabled) return {reason:'Disarm and turn off monitoring on desktop'}
  if(track.midiOutputDevice) return {reason:'External MIDI output assigned'}
  if(track.clips?.length || track.midiClips?.length ||
    [track.takes,track.takeComps].some(t=>t!=null && (!Array.isArray(t)||t.length)))
    return {reason:'Track has clips or takes'}
  const kind=track.type==='audio' && !track.instrumentPlugin && !track.samplerSamplePath && !track.builtInInstrument
    ?'clips':track.type==='instrument' || track.type==='midi'?'midiClips':undefined
  if(!kind) return {reason:'Unsupported track type or instrument routing'}
  return fields[kind]===undefined?{reason:'Missing clip list in template'}:{kind,at:fields[kind]}
}

// Desktop resolves these contracts on recall, even on an unused track
// without automation lanes. No vendor state or control names enter the UI.
function hasSafeControls(params:unknown,stage=false){
  return Array.isArray(params)&&params.some(param=>{
    const address=typeof param==='string'&&savedAutomationAddress(param)
    if(!address)return false
    return stage===(address.chain==='master'||address.chain==='monitor')
  })
}

function protectedPendingSlot(value:unknown){
  if(!value||typeof value!=='object')return false
  const slot=value as Record<string,unknown>
  const {chain,safeParams,safeParameters}=slot
  if((chain!=='track'&&chain!=='input')||!slot.pluginPath)return false
  const matches=(param:unknown)=>typeof param==='string'&&savedAutomationAddress(param)?.chain===chain
  return (Array.isArray(safeParams)&&safeParams.some(matches))||
    (Array.isArray(safeParameters)&&safeParameters.some(entry=>matches(entry?.param)))
}

// Legacy projects can retain an entire missing effect on its automation
// lane alone. Match prepareUnavailableFXForLoad without expanding the
// recovery plan or returning private paths and parameter IDs to the UI.
function laneRecovery(track:Header){
  let found=false
  if(Array.isArray(track.automationLanes))for(const lane of track.automationLanes){
    const pending=lane?.unavailableParameter
    if(!pending||pending.fxKey||pending.parameterOnly||typeof pending.pluginPath!=='string'||
        !pending.pluginPath||typeof pending.param!=='string')continue
    const chain=savedAutomationAddress(pending.param)?.chain
    if(chain!=='input'&&chain!=='track')continue
    if(audioUnit(pending.pluginPath))return 'au'
    found=true
  }
  return found?'other':undefined
}

export function nativeInventory(project:PortableProject) {
  const fields=slots(project.json)
  if (fields.length!==project.data.tracks.length) throw Error('Invalid desktop track list.')
  const receivers=new Set<string>(),drivers=new Set<string>()
  for(const t of project.data.tracks){
    if(Array.isArray(t.sends))for(const send of t.sends)
      if(typeof send?.destTrackId==='string')receivers.add(send.destTrackId)
    if(Array.isArray(t.trackFXSidechains))for(const id of t.trackFXSidechains)
      if(typeof id==='string' && id)drivers.add(id)
    if(Array.isArray(t.unavailableFX))for(const fx of t.unavailableFX)
      if(typeof fx?.sidechain==='string' && fx.sidechain)drivers.add(fx.sidechain)
  }
  let hasUnits=false
  let protectedControls=hasSafeControls(project.data.masterAutomationSafeParams,true)
  const foundUnit=()=>{hasUnits=true}
  const targets:Target[]=project.data.tracks.map((track,i)=>{
    const input=chain(track,'input')
    const plugins=[input && 'Input: '+input,label(track.instrumentPlugin)||label(track.builtInInstrument)||
      (track.samplerSamplePath?'Sampler':''),chain(track,'track')].filter(Boolean).join(' · ')
    const assigned=slot(track,fields[i])
    const alerts=[noState(track,'input'),noState(track,'track')].filter(Boolean)
    if(hasSafeControls(track.automationSafeParams)||
        (Array.isArray(track.unavailableFX)&&track.unavailableFX.some(protectedPendingSlot))){
      protectedControls=true
      alerts.push('Check Automation Safe controls on desktop.')
    }
    const recovery=laneRecovery(track)
    if(recovery)alerts.push('Desktop may recover an effect from saved automation. Check its settings before playback.')
    const unitInstrument=audioUnit(track.instrumentPlugin)
    if(unitInstrument || recovery==='au' || [track.trackFXPaths,track.inputFXPaths].some(paths=>Array.isArray(paths)&&paths.some(audioUnit)) ||
        (Array.isArray(track.unavailableFX)&&track.unavailableFX.some(fx=>audioUnit(fx?.pluginPath)))){
      foundUnit()
      alerts.push(unitInstrument
        ? 'Audio Unit instrument. Include a muted audio backup in case the notes open silently.'
        : 'Audio Unit effects. Keep a rendered copy to preserve the sound.')
    }
    if(Array.isArray(track.unavailableFX) && track.unavailableFX.length)
      alerts.push('Desktop saved unavailable effects. Check recovery there. '+missingSlots(track))
    if(track.soloSafe===true)alerts.push('Solo Safe keeps this destination in the mix when other tracks are soloed.')
    if(track.muted) alerts.push('This destination is muted.')
    if(track.volume===0 || typeof track.volumeDB==='number' && track.volumeDB<=-150)
      alerts.push('This destination has no output level.')
    else if((track.volumeDB??0)!==0 || (track.volume??1)!==1)
      alerts.push('The desktop fader changes the playback level.')
    if((track.trimVolumeDB??0)!==0)alerts.push('Desktop gain trim changes the playback level.')
    if((track.pan??0)!==0)alerts.push('Desktop pan is off centre.')
    // The native loader restores this strip separately from the plug-in
    // slots. A track can have an empty insert list and still process audio.
    if(track.assistedMix && typeof track.assistedMix==='object' && 'strip' in track.assistedMix && track.assistedMix.strip)
      alerts.push('Desktop balance applies channel EQ or compression.')
    if(track.masterSendEnabled===false) alerts.push('The main output is disconnected.')
    if(receivers.has(track.id))alerts.push('This track receives audio from another track.')
    if(drivers.has(track.id))alerts.push('This track drives a sidechain on desktop.')
    if(track.trackChannelCount!=null && track.trackChannelCount!==2)
      alerts.push('This desktop track is not stereo.')
    if(track.outputChannelCount!=null && track.outputChannelCount!==2 || track.parentFolderId ||
      track.phaseInverted || track.stereoWidth!=null && track.stereoWidth!==100)
      alerts.push('Desktop channel layout, folder, polarity or width may change the sound.')
    if(track.outputStartChannel || Array.isArray(track.sends) && track.sends.length)
      alerts.push('Check the saved output routing and sends on desktop.')
    if(track.playbackOffsetMs || Array.isArray(track.automationLanes) && track.automationLanes.length)
      alerts.push('Desktop automation or a playback offset may change this part.')
    if(assigned.kind==='midiClips'){
      if(Array.isArray(track.midiEffects)&&track.midiEffects.length)
        alerts.push('Desktop MIDI effects · '+track.midiEffects.length+'. Notes may change on playback.')
      if(track.articulationMapId)alerts.push('Check the desktop articulation map before playback.')
      if(!track.instrumentPlugin && !track.builtInInstrument && !track.samplerSamplePath)
        alerts.push('No instrument is configured. Assign one on desktop to hear the notes.')
      if(track.instrumentPlugin && !track.instrumentState)
        alerts.push('No instrument state was saved. Check the preset on desktop.')
    }
    const plain=assigned.kind==='clips' && !plugins && !alerts.length
    const match=typeof track.name==='string'&&track.name===label(track.name)?track.name.trim():undefined
    return {match,channel:channelLabel(track),name:(i+1)+' · '+(label(track.name)||'Track'),id:track.id,chain:plugins,...assigned,plain,
      ...(alerts.length&&{warning:alerts.join(' ')})}
  })
  const warnings:string[]=[]
  if(protectedControls)warnings.push('This template protects plug-in controls with Automation Safe. Check missing effects on desktop. Changed instrument, master or monitor controls can prevent the whole project from opening, even with unmapped tracks. Verify the template on desktop and save a separate stereo mix.')
  if(project.data.isMasterMuted || project.data.masterVolume===0)
    warnings.push('The desktop master is muted or at zero. Check the output before playback.')
  const {masterFinish,masterVolume,masterTrimVolumeDB,masterMono,masterPan,masterAutomationLanes}=project.data
  if(masterFinish && typeof masterFinish==='object' && 'style' in masterFinish &&
      typeof masterFinish.style==='string' && Object.prototype.hasOwnProperty.call(styles,masterFinish.style))
    warnings.push('Desktop mastering · '+masterFinish.style+
      ('bypass' in masterFinish && masterFinish.bypass?' (bypassed).':'. This also processes unmuted backups.'))
  if((masterVolume??1)!==1 && masterVolume!==0 || (masterTrimVolumeDB??0)!==0 || masterMono ||
      (masterPan??0)!==0 || Array.isArray(masterAutomationLanes)&&masterAutomationLanes.length)
    warnings.push('Check the desktop master level, pan, mono switch and automation before comparing playback.')
  if(project.data.tracks.some(t=>t.soloed))
    warnings.push('A desktop track is soloed. Other parts may be silent.')
  const master=stage(project.data,'master',foundUnit)
  const monitor=stage(project.data,'monitor',foundUnit)
  if(hasUnits)warnings.push('This template uses Apple Audio Units. OpenStudio 0.1.10 cannot load AU or AUv3 plug-ins. Keep rendered audio and the original project. Check replacement plug-ins and automation on desktop.')
  // project.ts restores saved live inputs after loading the whole graph.
  // Record Safe prevents arming, but does not prevent monitoring.
  if(project.data.tracks.some(t=>t.monitorEnabled===true || (t.armed===true&&!t.recordSafe)))
    warnings.push('Opening this copy on desktop can restore recording arms or input monitoring, even on unmapped tracks. Disarm and turn off monitoring before collecting a new copy if needed.')
  return {targets,master,monitor,warnings}
}

// Run before materializing WAV files as well as when previewing the mapping.
// A backup is a second destination, never an alias for an occupied slot.
export function mappingReview(routes:NativeMap['routes'],targets:Target[],requireBackups=false){
  const byId=new Map(targets.map(t=>[t.id,t]))
  const taken=new Set<string>()
  let notes=0,backups=0,unsafe=0
  const result=(issue:string)=>({notes,backups,unsafe,issue})
  for(const route of routes){
    const target=byId.get(route.destination)
    if(!target?.kind)return result('Choose a compatible empty desktop track.')
    if(taken.has(target.id))return result('Choose a different destination for each track and backup.')
    taken.add(target.id)
    if(target.kind==='midiClips')notes++
    if(route.backup===undefined)continue
    const backup=byId.get(route.backup)
    if(target.kind!=='midiClips' || backup?.kind!=='clips')return result('Choose an empty audio track for the instrument backup.')
    if(taken.has(backup.id))return result('Choose a different destination for each track and backup.')
    taken.add(backup.id)
    backups++
    if(!backup.plain)unsafe++
  }
  return result(requireBackups && (notes>backups||unsafe)
    ?'Choose an unused stereo audio track without effects, level, pan or routing warnings for each note backup.':'')
}

// Only suggest unused, empty audio tracks without saved effects. This
// edits the mapping draft, never the template or the user's source tracks.
export function suggestBackups(routes:NativeMap['routes'],targets:Target[]){
  const used=new Set(routes.flatMap(r=>[r.destination,r.backup]))
  const notes=new Set(targets.filter(t=>t.kind==='midiClips').map(t=>t.id))
  const slots=targets.filter(t=>t.kind==='clips'&&t.plain&&!used.has(t.id))
  let missing=0,added=0
  const next=routes.map(r=>{
    if(r.backup || !notes.has(r.destination)) return r
    missing++
    return added<slots.length?{source:r.source,destination:r.destination,backup:slots[added++].id}:r
  })
  return {next,missing,added}
}

// Match names only when both sides are unambiguous. Keep ineligible slots in
// the ambiguity check. A muted duplicate should never reroute a user's part.
export function matchTracks(tracks:Track[],routes:NativeMap['routes'],targets:Target[]){
  const additions:NativeMap['routes']=[]
  const occupied=new Set(routes.flatMap(r=>[r.destination,r.backup]))
  for(const t of tracks){
    const name=t.name.trim()
    if(!name||routes.some(r=>r.source===t.id)||tracks.filter(o=>o.name.trim()===name).length!==1)continue
    const candidates=targets.filter(x=>x.match===name)
    if(candidates.length!==1)continue
    const slot=candidates[0]
    if(!slot.kind||slot.warning||occupied.has(slot.id)||(slot.kind==='midiClips'&&(!canSendNotes(t)||printEdits(t))))continue
    additions.push({source:t.id,destination:slot.id})
  }
  return additions
}

// The native note descriptor has no gain, ramp or processed PCM. Preserve
// zero gain as a mute. A muted print can retain the other clip-level edits.
export function printEdits(track:Track){
  const kinds=new Set<string>()
  for(const c of track.clips){
    if(c.level){
      if(c.level.gain!==1&&c.level.gain!==0)kinds.add('clip gain')
      if(c.level.fadeIn||c.level.fadeOut)kinds.add('fades')
    }
    if(c.processing||c.warpSource)kinds.add('printed processing')
  }
  return [...kinds].join(', ')
}
export function needsPrintReview(source:Track,route:NativeMap['routes'][number]){
  return !route.backup&&!!printEdits(source)&&
    (route.notesOnly?.source!==source||route.notesOnly.destination!==route.destination)
}

export function canSendNotes(t:Track) {
  return !!t.clips.length && t.clips.every(c=>c.pattern && !c.pattern.notes.some(n=>n.mpe?.length) &&
    performed(c.pattern).some(n=>localStep(c.pattern!,n.step)<c.offset+c.length && localStep(c.pattern!,n.step+n.length)>c.offset))
}

// A template keeps the desktop mixer. Preserve intentionally silent parts
// on their new clips instead of overwriting destination channels. Solos and
// the portable master are audition controls here, never permanent clip edits.
// Pre-fader and sends-only signals can survive a silent main path.
export function mappedMute(doc:Session,track:Track) {
  if(track.muted) return 'Source track muted'
  const buses=doc.buses?.map(bus=>({...bus,soloed:false}))
  return audibleTrack({...doc,buses,master:1,masterMuted:false},track,false)?'':'No active source output'
}

function noteClip(clip:Clip,color:string) {
  const pattern=clip.pattern!
  const duration=clip.length/RATE
  const time=(step:number)=>(localStep(pattern,step)-clip.offset)/RATE
  const events:{type:string;timestamp:number;note?:number;notePairId?:string;velocity?:number;controller?:number;value?:number}[]=[]
  for (const [index,n] of performed(pattern).entries()) {
    const start=Math.max(0,time(n.step)), stop=Math.min(duration,time(n.step+n.length))
    if (stop<=start) continue
    const pair={note:n.pitch,notePairId:clip.id+'-'+index}
    events.push({...pair,type:'noteOn',timestamp:start,velocity:n.velocity},
      {...pair,type:'noteOff',timestamp:stop,velocity:0})
  }
  // Preserve the desktop ordering for simultaneous CC and pitch-bend events.
  for (const lane of [...controlLanes.filter(l=>l!=='bend'),'bend' as const]) {
    const controls=pattern.controls?.filter(c=>c.lane===lane)
    if (!controls?.length) continue
    const reset=controlDefaults[lane]
    const send=(timestamp:number,v:number)=>events.push(lane==='bend'?
      {type:'pitchBend',timestamp,value:v+8192}:lane==='pressure'?
      {type:'channelPressure',timestamp,value:v}:{type:'cc',timestamp,controller:controlCC[lane],value:v})
    let initial=reset
    for (const c of controls) {
      const at=time(c.step)
      if (at<=0) initial=c.value
      else if (at<duration) send(at,c.value)
    }
    send(0,initial)
    send(duration,reset)
  }
  const rank=(type:string)=>type==='noteOff'?0:type==='noteOn'?2:1
  events.sort((a,b)=>a.timestamp-b.timestamp || rank(a.type)-rank(b.type))
  return {id:clip.id,name:clip.name,startTime:clip.start/RATE,duration,color,events,
    preserveExactTiming:true,muted:!!clip.level?.muted || clip.level?.gain===0}
}

export function insertNative(original:PortableProject,pairs:{source:Track;target:Target;mute:boolean}[],audio:PortableProject) {
  const inserts=pairs.map(({source,target,mute})=>{
    const clips=target.kind==='clips' ? audio.data.tracks.find(t=>t.id===source.id)?.clips :
      source.clips.map(c=>noteClip(c,source.color))
    if (!target.at || !clips?.length) throw Error('Choose a compatible empty desktop track.')
    const projected=mute?clips.map(clip=>({...clip,muted:true})):clips
    return {at:target.at,text:JSON.stringify(projected).slice(1,-1)}
  }).sort((a,b)=>a.at-b.at)
  // One forward pass even when routing many tracks into a large template.
  let last=0, json=''
  for (const {at,text} of inserts) {
    if (at<=last) throw Error('Choose a different destination for each track.')
    json+=original.json.slice(last,at)+text
    last=at
  }
  return readPortableProject(json+original.json.slice(last))
}

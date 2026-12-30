import {readPortableProject} from '../../src/platform/project/portableProject'
import {parseValidatedProject} from '../../src/utils/projectValidation'
import {parseProductionDocument,type VocalSource} from '../../src/utils/productionDocument'
import {PROJECT_MEDIA_FIELDS} from '../../src/utils/projectMedia'
import {BYTE_LIMIT,FRAME_LIMIT,PROJECT_LIMIT,RATE,TRACK_LIMIT,colors,framesOf,sourceBytes,storageBytes,uid,validate,
  type Media,type Session,type Source,type Track} from '../session'
import {checkDesktop} from '../desktopCheck'
import type {Rights} from './approvedDialogue'
import {checkCues,type Cue} from './cues'

interface Candidate {
  id:string;voiceId:string;label:string;offset:number;length:number
  accepted:boolean;rights:Rights;evidence:string
}
interface ReturnedLine {
  id:string;characterId:string;cue:Cue;takes:readonly Candidate[]
}
export interface DialogueBank {
  id:string;lines:readonly ReturnedLine[];desktopOnly:readonly string[]
  source:(voiceId:string)=>Source
}
function requireBank(value:unknown,error='Use the original recorded dialogue export and its matching desktop project.'):asserts value {
  if(!value)throw Error(error)
}
const id=/^[a-zA-Z0-9_-]{1,128}$/
const voicePath=(v:VocalSource)=>'media/take-'+v.id+'.wav'
function validVoice(v:VocalSource):asserts v is VocalSource&{rights:Rights}{
  requireBank(id.test(v.id)&&!v.design&&!v.speech&&!v.channelSource&&
    (v.rights==='self'||v.rights==='permission'||v.rights==='licensed')&&v.evidence.trim(),
    'Only original recorded voices with permission and provenance are supported.')
}
function descriptor(json:string,original:boolean){
  try{
    const project=readPortableProject(json)
    if(original)checkDesktop(project)
    const data=parseValidatedProject(json)
    const production=parseProductionDocument(data.productionDocument)
    requireBank(production.version===2&&!production.video&&project.data.projectSampleRate===RATE)
    return {id:project.data.projectPersistentId,production,tracks:project.data.tracks,data:project.data}
  }catch{throw Error('Unsupported dialogue project. Use an approved recording export from OpenStudio.')}
}

// The native app resolves references during Open. A regular Save can contain
// absolute paths. Only use the last component to verify the voice already
// identified in the supplied ZIP. No native path leaves this reader.
function localName(value:string) {
  requireBank(value&&!/[\u0000-\u001f?#%]/.test(value))
  const path=value.replace(/\\/g,'/')
  const prefix=path.match(/^(?:[A-Za-z]:)?\//)?.[0]
  if(!prefix)requireBank(/^media\/take-[a-zA-Z0-9_-]{1,128}\.wav$/.test(path))
  const parts=path.slice(prefix?.length??0).split('/')
  requireBank(parts.every(part=>part&&part!=='.'&&part!=='..'&&!part.includes(':')))
  return parts[parts.length-1]
}
function validatePaths(value:unknown,names:Set<string>,depth=0){
  requireBank(depth<64)
  if(!value||typeof value!=='object')return
  if(Array.isArray(value)){for(const row of value)validatePaths(row,names,depth+1);return}
  for(const [key,field] of Object.entries(value)){
    if(PROJECT_MEDIA_FIELDS.has(key)&&field){
      requireBank(typeof field==='string')
      if((key==='metronomeClickPath'||key==='metronomeAccentPath')&&field.startsWith('builtin:'))continue
      requireBank(names.has(localName(field)))
    }else if(typeof field==='object')validatePaths(field,names,depth+1)
  }
}

export function dialogueBank(json:string,files:Media,updated?:string):DialogueBank{
  const original=descriptor(json,true)
  const replacement=updated===undefined?original:descriptor(updated,false)
  requireBank(typeof original.id==='string'&&id.test(original.id)&&replacement.id===original.id,
    'This desktop project belongs to a different dialogue ZIP.')
  const voices=new Map(original.production.voices.map(v=>[v.id,v]))
  requireBank(files.size&&files.size===voices.size&&files.size<=512&&storageBytes(files)<=BYTE_LIMIT)
  const sources=new Map<string,Source>()
  const names=new Set<string>()
  for(const v of voices.values()){
    validVoice(v)
    const audio=files.get(voicePath(v))
    requireBank(v.filePath===voicePath(v)&&audio)
    sources.set(v.id,audio)
    names.add('take-'+v.id+'.wav')
  }
  requireBank(original.tracks.length===1&&original.tracks[0].muted===true)
  validatePaths(original.data,names)
  if(replacement!==original)validatePaths(replacement.data,names)
  const originalLines=new Map(original.production.cues.map(c=>[c.id,c]))
  const origins=new Set<string>()
  for(const line of originalLines.values()){
    const d=line.dialogue
    requireBank(id.test(line.id)&&d?.status==='approved'&&d.accepted&&d.takes.length>0&&d.takes.length<=8)
    for(const t of d.takes){
      const audio=sources.get(t.voiceId)
      requireBank(id.test(t.id)&&audio&&!origins.has(t.voiceId)&&t.offset===0&&Math.round(t.duration*RATE)===framesOf(audio))
      origins.add(t.voiceId)
    }
  }
  requireBank(origins.size===sources.size)
  for(const v of replacement.production.voices){
    const before=voices.get(v.id)
    validVoice(v)
    requireBank(before&&before.rights===v.rights&&before.evidence===v.evidence&&localName(v.filePath)==='take-'+v.id+'.wav',
      'The source, permission or provenance changed. Review and import the new recording separately.')
  }
  // Disclose which edits stay in the desktop document before take consent.
  // Carry labels only. Never copy private directions, bindings or timings
  // into the returned cue or its provenance notes.
  const desktopOnly=new Set<string>()
  const {reviews,characters,narration,speechPreparation}=replacement.production
  if(reviews.length)desktopOnly.add('review comments')
  if(narration?.length)desktopOnly.add('narration')
  if(speechPreparation)desktopOnly.add('speech preparation')
  if(characters?.some(c=>c.voiceBinding||c.voicesByLanguage))desktopOnly.add('voice assignments')
  const lines:ReturnedLine[]=[]
  for(const line of replacement.production.cues){
    const previous=originalLines.get(line.id)?.dialogue
    const d=line.dialogue
    const actor=replacement.production.characters?.find(c=>c.id===d?.characterId)
    requireBank(previous&&d&&actor&&id.test(actor.id)&&d.takes.length>0&&d.takes.length<=8)
    if(line.translation)desktopOnly.add('translation links')
    if(line.voiceOverride)desktopOnly.add('voice assignments')
    if(d.direction||d.notes)desktopOnly.add('line direction and notes')
    if(d.takes.some(t=>t.alignment||t.reviewedWordStarts||t.manualWordTiming))desktopOnly.add('word timing')
    const cue:Cue={id:line.id,text:line.text,from:Math.round(line.start*RATE),to:Math.round(line.end*RATE),
      line:{speaker:actor.name,language:d.language}}
    const takes=d.takes.map(t=>{
      const voice=voices.get(t.voiceId)
      const audio=sources.get(t.voiceId)
      requireBank(voice&&audio&&previous.takes.some(slot=>slot.id===t.id&&slot.voiceId===t.voiceId),
        'This take was added or its source changed. Review the new recording separately.')
      validVoice(voice)
      const offset=Math.round(t.offset*RATE)
      const length=Math.round((t.offset+t.duration)*RATE)-offset
      requireBank(length>0&&offset>=0&&length+offset<=framesOf(audio)&&cue.from+length<=FRAME_LIMIT,
        'A take falls outside its original recording or the project timeline.')
      return Object.freeze({id:t.id,voiceId:t.voiceId,label:t.label,offset,length,
        accepted:d.status==='approved'&&d.accepted?.takeId===t.id,rights:voice.rights,evidence:voice.evidence})
    })
    Object.freeze(cue.line)
    lines.push(Object.freeze({id:line.id,characterId:actor.id,cue:Object.freeze(cue),takes:Object.freeze(takes)}))
  }
  requireBank(lines.length>0)
  lines.sort((a,b)=>a.cue.from-b.cue.from)
  checkCues(lines.map(line=>line.cue))
  return Object.freeze({id:original.id,lines:Object.freeze(lines),desktopOnly:Object.freeze([...desktopOnly]),source:(voiceId:string)=>{
    const audio=sources.get(voiceId)
    requireBank(audio)
    return audio
  }})
}

export function planDialogueReturn(doc:Session,media:Media,bank:DialogueBank,chosenIds:readonly string[]){
  const chosen=new Set(chosenIds)
  requireBank(chosen.size>0&&chosenIds.length===chosen.size,'Choose each recording once.')
  const rows:{line:ReturnedLine;take:Candidate;lane:number;name:string}[]=[]
  const lanes:{character:string;end:number;name:string}[]=[]
  const additions:Cue[]=[]
  const credits=new Map<string,string[]>()
  let bytes=0
  for(const [i,line] of bank.lines.entries()){
    const {cue,characterId}=line
    let added=false
    for(const [j,take] of line.takes.entries()){
      if(!chosen.delete(take.id))continue
      if(!added){additions.push(cue);added=true}
      const ref=(i+1)+'.'+(j+1)
      const name=('Return '+ref+' · '+take.label).slice(0,80)
      let lane=lanes.findIndex(l=>l.character===characterId&&l.end<=cue.from)
      if(lane<0){
        lane=lanes.length
        lanes.push({character:characterId,end:0,name:('Dialogue '+(lane+1)+' · '+cue.line!.speaker).slice(0,80)})
      }
      lanes[lane].end=cue.from+take.length
      rows.push({line,take,lane,name})
      const note=take.rights+' · '+take.evidence
      const refs=credits.get(note)??[]
      refs.push(ref)
      credits.set(note,refs)
      bytes+=sourceBytes(bank.source(take.voiceId))
    }
  }
  requireBank(!chosen.size,'A selected recording is missing. Review the bank again.')
  requireBank(doc.tracks.length+lanes.length<=TRACK_LIMIT&&doc.tracks.reduce((n,t)=>n+t.clips.length,0)+rows.length<=512,
    'Leave room for the selected clips and muted dialogue tracks.')
  requireBank(storageBytes(media)+bytes<=PROJECT_LIMIT,'These recordings exceed the project audio limit.')
  requireBank((doc.cues?.length??0)+additions.length<=512,'Use up to 512 lines in this project.')
  requireBank([...doc.cues??[],...additions].reduce((count,cue)=>count+cue.text.length,0)<=96000,
    'Use up to 96,000 characters across all lines in this project.')
  const receipt=['Dialogue return · '+bank.id,...[...credits].map(([note,refs])=>refs.join(', ')+' · '+note)].join('\n')
  const notes=[doc.notes,receipt].filter(Boolean).join('\n')
  requireBank(notes.length<=4096,'These credits exceed Project notes. Choose fewer recordings or shorten the current notes.')
  return {doc,media,bank,rows,lanes,receipt,notes,additions,bytes}
}

export function createDialogueReturn(doc:Session,media:Media,plan:ReturnType<typeof planDialogueReturn>,confirmed:boolean){
  requireBank(confirmed,'Confirm permission, source and placement before copying these takes.')
  requireBank(plan.doc===doc&&plan.media===media,'The project changed. Review the dialogue return again.')
  const {rows,lanes,notes,additions}=plan
  const tracks:Track[]=lanes.map((lane,i)=>({id:uid(),name:lane.name,color:colors[(doc.tracks.length+i)%colors.length],
    muted:true,soloed:false,volume:1,clips:[]}))
  const next=new Map(media),ids:string[]=[]
  for(const {line,take,lane,name} of rows){
    const asset=uid(),id=uid()
    next.set(asset,plan.bank.source(take.voiceId))
    tracks[lane].clips.push({id,name,asset,start:line.cue.from,offset:take.offset,length:take.length})
    ids.push(id)
  }
  const cues=[...doc.cues??[],...additions.map(cue=>({...cue,id:uid()}))].sort((a,b)=>a.from-b.from)
  const updated={...doc,notes,cues,tracks:[...doc.tracks,...tracks]}
  validate(updated,next)
  return {doc:updated,media:next,ids}
}

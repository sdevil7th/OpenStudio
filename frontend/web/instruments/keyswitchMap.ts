import {parseArticulationMap,type ArticulationMap,type ArticulationEntry} from '../../src/utils/midiArticulations'
import {guitarSwitches,prepareSwitches,validateTrigger,type Keyswitch} from './keyswitch'
import {validTempo} from '../metronome/tempo'
import {patternSizes,type Pattern} from './pattern'

export type Library=ArticulationMap
export type Assignments=Map<number,Keyswitch>
export type MapReview={map:Library;draft?:Assignments;count:number;reason?:string}
const format='openstudio-articulation-map'
const limit=128*1024
const invalid=()=>Error('Choose a complete OpenStudio articulation map with readable names, unique IDs and valid assignments.')
const fields=(value:unknown,names:string):value is Record<string,unknown>=>{
  const keys=names.split(' ')
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&
    keys.every(key=>Object.prototype.hasOwnProperty.call(value,key))
}
function name(value:string){
  if(typeof value!=='string'||value.length>80||!value.trim().replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim()||
    /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value))throw invalid()
  return value.trim()
}
export function triggerDetails(s:Keyswitch|ArticulationEntry){
  if(s.type==='program')return 'Program '+s.number+' · '+s.leadMs+' ms early'
  if(s.type==='cc')return 'CC'+s.number+' = '+s.value+' · '+s.leadMs+' ms early'
  return 'Key '+s.number+' · velocity '+s.value+' · '+s.leadMs+' ms early · '+s.durationMs+' ms long'
}
export function assignEntry(entry:ArticulationEntry,note:{step:number;pitch:number}):Keyswitch{
  const {type,number,value,leadMs,durationMs,name}=entry
  return {step:note.step,pitch:note.pitch,type,number,value,leadMs,durationMs,name}
}
function checked(raw:unknown):Library{
  if(!fields(raw,'id name entries')||!Array.isArray(raw.entries)||raw.entries.length>128||!raw.entries.length||
      raw.entries.some(s=>!fields(s,'id name type channel number value leadMs durationMs')||typeof s.type!=='string'))throw invalid()
  const map=parseArticulationMap(raw)
  for(const item of map.entries){
    if(item.channel!==1)throw Error('Portable articulation maps use channel 1 only.')
    validateTrigger(item)
    item.name=name(item.name)
  }
  return {...map,name:name(map.name)}
}

// Each note owns an independent snapshot. Removing a reusable definition
// cannot silently erase a user's staged note change. Re-add snapshots that
// are not already named in the library when serializing the assignment file.
export function rememberTrigger(map:Library,s:Keyswitch){
  const {number,value,leadMs,durationMs,type='keyswitch'}=s
  const title=name(s.name||((type==='keyswitch'&&guitarSwitches[number-24])||triggerDetails(s)))
  const found=map.entries.find(e=>e.name===title&&e.type===type&&e.number===number&&e.value===value&&
    e.leadMs===leadMs&&e.durationMs===durationMs)
  if(found)return {map,id:found.id}
  if(map.entries.length>=128)throw Error('Keep at most 128 definitions, including any variations assigned to notes.')
  const entry={type,id:crypto.randomUUID(),channel:1,number,value,leadMs,durationMs,name:title}
  validateTrigger(entry)
  return {map:{...map,entries:[...map.entries,entry]},id:entry.id}
}

export function mapFile(pattern:Pattern,library:Library,notes:Assignments){
  prepareSwitches(pattern,[...notes.values()])
  let map=library
  const assignments=Array.from(notes,([index,trigger])=>{
    const n=pattern.notes[index]
    if(!n||n.pitch!==trigger.pitch||n.step!==trigger.step)throw invalid()
    const saved=rememberTrigger(map,trigger)
    map=saved.map
    return {entry:saved.id,pitch:n.pitch,step:n.step,delay:n.delay??0}
  })
  const {tempo,bars}=pattern
  const body={format,version:1,map:checked(map),tempo,bars,assignments}
  const file=new Blob([JSON.stringify(body)],{type:'application/json'})
  if(file.size>limit)throw Error('Use a smaller articulation map.')
  return file
}

export async function readMap(file:Blob,pattern:Pattern):Promise<MapReview>{
  if(!file.size||file.size>limit)throw Error('Choose a JSON map up to 128 KiB.')
  const bytes=await file.arrayBuffer()
  if(bytes.byteLength!==file.size)throw invalid()
  let raw:unknown
  try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch{throw invalid()}
  // A plain desktop ArticulationMap contains definitions only.
  if(fields(raw,'id name entries'))return {map:checked(raw),count:0}
  if(!fields(raw,'format version map tempo bars assignments')||raw.format!==format||raw.version!==1||
    typeof raw.tempo!=='number'||!validTempo(raw.tempo)||!patternSizes.includes(raw.bars as Pattern['bars'])||
    !Array.isArray(raw.assignments)||raw.assignments.length>64)throw invalid()
  const map=checked(raw.map)
  const count=raw.assignments.length
  if(!count)return {map,count}
  const unique=new Set<string>(),draft:Assignments=new Map()
  const inRange=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max
  for(const target of raw.assignments){
    if(!fields(target,'entry step pitch delay')||!inRange(target.pitch,24,95)||
        !inRange(target.step,0,Number(raw.bars)*16-1)||!inRange(target.delay,0,119))throw invalid()
    const key=target.pitch+'@'+target.step
    const entry=map.entries.find(e=>e.id===target.entry)
    if(!entry||unique.has(key))throw invalid()
    unique.add(key)
    const index=pattern.notes.findIndex(n=>n.pitch===target.pitch&&n.step===target.step&&(n.delay??0)===target.delay)
    if(index>=0)draft.set(index,assignEntry(entry,pattern.notes[index]))
  }
  if(count!==draft.size||pattern.tempo!==raw.tempo||pattern.bars!==raw.bars)
    return {map,count,reason:'Timing or target notes differ. Load only the definitions and assign them again.'}
  try{prepareSwitches(pattern,[...draft.values()])}
  catch(e){return {map,count,reason:e instanceof Error?e.message:'Reassign these definitions.'}}
  return {map,count,draft}
}

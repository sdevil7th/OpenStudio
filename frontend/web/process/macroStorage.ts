import {rackMacro,type Curves} from './macro'
import type {Preset} from './preset'

// Device-only, shared by editors in this browser profile. Never store rendered
// sound, model bytes, file paths or live picker handles with these controls.
export const macroKey='openstudio.portable.rack-macros.v1'
type Device=Pick<Storage,'getItem'|'setItem'>
interface Entry {name:string;a:Preset;b:Preset;curves?:Curves}
export interface PairList {raw:string|null;names:string[]}
export const pairId=(name:string)=>name.trim().normalize('NFKC').toLowerCase()

function clean(value:string){
  if(typeof value!=='string'||value.length>64||/[\p{Cc}\p{Bidi_Control}]/u.test(value)||
    !pairId(value).replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim())
    throw Error('Use 1–64 visible characters for the pair name.')
  return value.trim()
}

function decode(raw:string|null):Entry[]{
  if(raw===null)return []
  try{
    if(raw.length>131072)throw Error()
    const data=JSON.parse(raw)
    if((data?.version!==1&&data?.version!==2)||Object.keys(data).length!==2||!Array.isArray(data.entries)||data.entries.length>32)throw Error()
    const ids=new Set<string>()
    for(const entry of data.entries){
      const name=clean(entry.name)
      const hasCurves=Object.hasOwn(entry,'curves')
      if(hasCurves&&(data.version!==2||!entry.curves||!Object.keys(entry.curves).length))throw Error()
      if(Object.keys(entry).length!==(hasCurves?4:3)||entry.name!==name||ids.has(pairId(name)))throw Error()
      ids.add(pairId(name))
      rackMacro(entry.a,entry.b,undefined,entry.curves)
    }
    if(data.version===2&&!data.entries.some((e:Entry)=>e.curves))throw Error()
    return data.entries
  }catch{
    throw Error('Cannot read saved macro pairs. No pairs were changed.')
  }
}

const list=(raw:string|null,entries:Entry[]):PairList=>({raw,names:entries.map(e=>e.name)})
export function readPairs(storage:Device){
  const raw=storage.getItem(macroKey)
  return list(raw,decode(raw))
}

function current(storage:Device,expected:PairList,label:string){
  const name=clean(label)
  const raw=storage.getItem(macroKey)
  if(raw!==expected.raw)throw Error('Saved pairs changed. Reload pairs and review the latest list.')
  const entries=decode(raw)
  const index=entries.findIndex(e=>pairId(e.name)===pairId(name))
  return {entries,index,name}
}

export function recallPair(storage:Device,expected:PairList,label:string,preset:Preset){
  const {entries,index}=current(storage,expected,label)
  if(index<0)throw Error('Select a saved pair.')
  const {a,b,curves}=entries[index]
  return rackMacro(a,b,preset,curves)
}

export type PairEdit={action:'add'|'replace';macro:ReturnType<typeof rackMacro>}|{action:'delete'}
// Invoke inside the writer lock. Always serialize the captured endpoints,
// even if the editor has subsequently moved to a position between them.
export function editPairs(storage:Device,expected:PairList,label:string,edit:PairEdit):PairList{
  const {entries,index,name}=current(storage,expected,label)
  if(edit.action!=='add'&&index<0)throw Error('Select a saved pair.')
  if(edit.action==='delete')entries.splice(index,1)
  else{
    const next:Entry={name,a:edit.macro.at(0),b:edit.macro.at(100)}
    if(Object.keys(edit.macro.curves).length)next.curves=edit.macro.curves
    if(edit.action==='add'){
      if(index>=0)throw Error('This pair name already exists.')
      if(entries.length>=32)throw Error('Remove a saved pair first. The limit is 32.')
      entries.push(next)
    }else entries[index]=next
  }
  // Old clients refuse a newer shape rather than overwriting the curves.
  const raw=JSON.stringify({version:entries.some(e=>e.curves)?2:1,entries})
  if(raw.length>131072)throw Error('The pair library is full. Remove a saved pair first.')
  const next=list(raw,decode(raw))
  storage.setItem(macroKey,raw)
  return next
}

export async function writePairs(expected:PairList,name:string,edit:PairEdit){
  if(!navigator.locks)throw Error('This browser cannot safely write saved pairs. You can still capture A and B.')
  return navigator.locks.request(macroKey,{ifAvailable:true},lock=>{
    if(!lock)throw Error('Another editor is saving macro pairs. Reload pairs before retrying.')
    return editPairs(localStorage,expected,name,edit)
  })
}

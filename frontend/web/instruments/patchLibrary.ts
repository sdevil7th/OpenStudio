import { readAcoustic, type AcousticPatch } from './acoustic'
import { readKit, type KitPatch } from './kit'
import { starters } from './starters'
import { readSynth, type Patch } from './synth'

export type InstrumentPatch=Patch|KitPatch|AcousticPatch
interface Entry {name:string;patch:InstrumentPatch}
export interface Bank {family:string;revision:number;entries:Entry[]}
export interface Operation {action:'save'|'replace'|'delete';name:string;expected:number;patch:InstrumentPatch}
export const bankLimit=64

function label(name:unknown) {
  if (typeof name!=='string' || !name.trim() || name.length>64 || /[\x00-\x1f\x7f]/.test(name))
    throw Error('Choose a sound name with 1–64 characters.')
  return name.trim()
}
export function named(bank:Bank,name:string) {
  const key=name.trim().toLowerCase()
  return bank.entries.find(item=>item.name.toLowerCase()===key)
}
function checked(family:string,patch:InstrumentPatch):InstrumentPatch {
  const {starter}=patch
  if (Object.keys(patch).length===2 && typeof starter==='string' && Object.hasOwn(starters,starter) &&
      !starters[starter].studio && starters[starter].family===family) {
    if (family==='Basic Synth' && 'synth' in patch) return {starter,synth:readSynth(patch.synth)}
    if (family==='Drums' && 'kit' in patch) return {starter,kit:readKit(patch.kit)}
    if ('acoustic' in patch) return {starter,acoustic:readAcoustic(starter,patch.acoustic)}
  }
  throw Error('The sound belongs to another instrument.')
}

export function readBank(family:string,data:Bank|undefined):Bank {
  if (data===undefined) return {family,revision:0,entries:[]}
  try {
    if (data.family!==family || Object.keys(data).length!==3 || !Number.isSafeInteger(data.revision) ||
        data.revision<1 || !Array.isArray(data.entries) || data.entries.length>bankLimit) throw Error()
    const seen=new Set<string>()
    const entries=Array.from(data.entries,item=>{
      const name=label(item.name), key=name.toLowerCase()
      if (seen.has(key) || Object.keys(item).length!==2) throw Error()
      seen.add(key)
      return {name,patch:checked(family,item.patch)}
    })
    return {family,entries,revision:data.revision}
  } catch { throw Error('Saved sounds are unreadable. Your library was left untouched.') }
}
export function modifyBank(bank:Bank,operation:Operation):Bank {
  const {action,expected,patch}=operation
  if (expected!==bank.revision) throw Error('Sounds changed in another window. Reload your library before saving.')
  const name=label(operation.name)
  const existing=named(bank,name)
  const entries=[...bank.entries]
  if (action==='save') {
    if (existing) throw Error('That name is already in use.')
    if (entries.length>=bankLimit) throw Error('This instrument holds 64 saved sounds. Remove one to save another.')
    entries.push({name,patch:checked(bank.family,patch)})
  } else {
    if (!existing) throw Error('Choose a saved sound.')
    const index=entries.indexOf(existing)
    if (action==='delete') entries.splice(index,1)
    else entries[index]={name,patch:checked(bank.family,patch)}
  }
  return {...bank,entries,revision:bank.revision+1}
}

// One checked read and optional replacement per transaction. Stale tabs
// cannot erase a newer list. A quota rejection retains the whole prior bank.
export async function localBank(family:string,operation?:Operation):Promise<Bank> {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('openstudio-instrument-sounds',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('banks')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  try {
    return await new Promise<Bank>((resolve,reject)=>{
      const tx=db.transaction('banks',operation?'readwrite':'readonly')
      const store=tx.objectStore('banks')
      const request=store.get(family)
      let result:Bank
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(tx.error)
      request.onsuccess=()=>{
        try {
          result=readBank(family,request.result)
          if (operation) {
            result=modifyBank(result,operation)
            store.put(result,family)
          }
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
    })
  } finally { db.close() }
}

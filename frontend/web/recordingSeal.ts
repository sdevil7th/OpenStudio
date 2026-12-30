import type {Draft,Snapshot} from './library'
import {assertStoredKey} from './projectLibrary'
import {channelsOf,framesOf,FRAME_LIMIT} from './session'

type Head={revision:number;doc:{id:string}}
const fields=new Set(['asset','secondAsset','extraAssets','name','channels','inputPins','speed','start',
  'correction','revision','project','checked','dialogue'])

// Older journals predate split pins and workspace provenance. Accept complete
// old layouts, but never infer a missing channel or silently discard extra data.
export function recordingLayout(draft:Draft) {
  if(!draft || typeof draft!=='object' || Object.keys(draft).some(k=>!fields.has(k)) ||
      typeof draft.name!=='string' || !draft.name.trim() || draft.name.includes('\0') || draft.name.length>32768 ||
      !Number.isSafeInteger(draft.start) || draft.start<0 || draft.start>=FRAME_LIMIT ||
      draft.correction!==undefined && (!Number.isInteger(draft.correction) || draft.correction<0 || draft.correction>24000) ||
      draft.speed!==undefined && (draft.speed!=='pitch' && draft.speed!=='tape' || draft.channels===undefined) ||
      draft.dialogue!==undefined && (draft.dialogue!==1 || draft.speed!==undefined || draft.secondAsset!==undefined || draft.correction!==0) ||
      draft.checked!==undefined && (draft.checked!==1 || draft.revision===undefined) ||
      draft.revision!==undefined && (!Number.isSafeInteger(draft.revision) || draft.revision<0) ||
      !!draft.revision!==(draft.project!==undefined))
    throw Error('Invalid recording information.')
  if(draft.project!==undefined) assertStoredKey(draft.project)
  const split=draft.secondAsset!==undefined
  const channels=draft.channels===undefined?1:draft.channels
  const extra=draft.extraAssets
  if(!Number.isInteger(channels) || channels<1 || channels>8 ||
      extra!==undefined && (!split || !Array.isArray(extra) || extra.length>6) ||
      (split ? channels!==2+(extra?.length??0) : channels>2))
    throw Error('Incomplete input recording.')
  const ids=split?[draft.asset,draft.secondAsset!,...(extra??[])]:[draft.asset]
  for(const id of ids) assertStoredKey(id)
  if(new Set(ids).size!==ids.length) throw Error('Recording source conflict.')
  const pins=draft.inputPins
  if(channels>2 && !pins || pins!==undefined && (!split || !Array.isArray(pins) || pins.length!==channels ||
      new Set(pins).size!==pins.length || Array.from(pins).some(i=>!Number.isInteger(i)||i<1||i>8)))
    throw Error('Invalid recording input assignment.')
  return {channels,ids,split}
}

export class JournalMismatch extends Error {
  constructor(){super('Recording information changed. The original blocks were retained. Reopen Studio to check recovery.')}
}

export function verifyRecordingOwner(draft:Draft,head?:Head) {
  recordingLayout(draft)
  if(draft.revision!==undefined && (draft.revision!==(head?.revision??0) || draft.project!==head?.doc.id))
    throw new JournalMismatch()
}

export function recordingIdentity(draft:Draft) {
  return JSON.stringify([draft.revision,draft.project,draft.name,draft.start,draft.correction,draft.speed,
    draft.channels,draft.asset,draft.secondAsset,draft.extraAssets,draft.inputPins,
    // Keep the exact original assignment string for pre-checksum journals.
    ...(draft.checked===undefined?[]:[draft.checked]),
    ...(draft.dialogue===undefined?[]:['dialogue',draft.dialogue])])
}

// Persist the assignment once, separately from the editable draft. Each
// subsequent strict block write advances only two counters. No audio reread,
// pins, names or long project IDs on the per-block metadata write.
export const assignmentKey='recording-assignment'
export const throughKey='recording-through'
export const journalKeys=['draft',assignmentKey,throughKey] as const

// getAll(key,1) distinguishes an absent record from a stored undefined.
// Compare only small plain metadata trees, never stringify ambiguous values
// (undefined, null, NaN, array holes) or trust an unbounded malformed object.
export function verifyEmptyJournal(expected:unknown[][],current:unknown[][],
    owner:Head|undefined,head:Head|undefined,blocks:number) {
  let remaining=128
  function same(a:unknown,b:unknown,depth=0):boolean {
    if (--remaining<0 || depth>5) return false
    if (!a || typeof a!=='object') return Object.is(a,b)
    if (!b || typeof b!=='object') return false
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length!==b.length) return false
    } else if (Object.getPrototypeOf(a)!==Object.prototype || Object.getPrototypeOf(b)!==Object.prototype) return false
    const keys=Object.keys(a)
    return keys.length<=remaining && keys.length===Object.keys(b).length && keys.every(k=>
      Object.prototype.hasOwnProperty.call(b,k) && same(Reflect.get(a,k),Reflect.get(b,k),depth+1))
  }
  if (blocks!==0 || (owner===undefined)!==(head===undefined) || owner?.revision!==head?.revision ||
      owner?.doc.id!==head?.doc.id ||
      expected.length!==journalKeys.length || !expected.some(row=>row.length) || !same(expected,current))
    throw new JournalMismatch()
}

export function verifyReceipt(draft:Draft,assignment:unknown,through:unknown,blocks:number,frames?:number) {
  if(draft.revision===undefined && assignment===undefined && through===undefined) return
  if(draft.revision===undefined || assignment!==recordingIdentity(draft) ||
      !Array.isArray(through) || through.length!==2 || through[0]!==blocks ||
      !Number.isSafeInteger(through[1]) || through[1]<(blocks?1:0) || through[1]>FRAME_LIMIT ||
      (!blocks && through[1]!==0) || (frames!==undefined && frames!==through[1])) throw new JournalMismatch()
}

// Every block contains all simultaneous channels. Match their exact draft,
// uninterrupted key range, and every output source inside the final IDB write.
// Checking keys is bounded and does not reread any audio on the commit path.
export function recordingSeal(draft:Draft,blocks:number,frames:number) {
  const {ids,channels,split}=recordingLayout(draft)
  const expected=recordingIdentity(draft)
  return (current:Draft|undefined,keys:IDBValidKey[],owner:Head|undefined,{doc,media}:Snapshot,assignment:unknown,through:unknown)=>{
    if(!current || current.project!==undefined && current.project!==doc.id) throw new JournalMismatch()
    verifyRecordingOwner(current,owner)
    verifyReceipt(current,assignment,through,blocks,frames)
    if(!blocks || !frames || keys.length!==blocks || keys.some((key,i)=>key!==i) ||
        recordingIdentity(current)!==expected || ids.some(id=>{
          const source=media.get(id)
          return !source || channelsOf(source)!==(split?1:channels) || framesOf(source)!==frames
        })) throw new JournalMismatch()
  }
}

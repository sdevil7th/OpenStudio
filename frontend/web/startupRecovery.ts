import {archiveAsync, unpack} from './archive'
import {versionId} from './projectLibrary'
import type {Host} from './host'
import type {Snapshot, Version} from './library'
import {addTake,blank,storageBytes,uid,type Media} from './session'
import type { JournalReader } from './journalPrefix'

// Keep the recovery surface unable to save, open a working project, connect a
// provider, or enumerate via versions() (which expires trash as a side effect).
export type RecoverySource = Pick<Host,'previous'|'version'|'recoveryVersions'>
export type RecoveryChoice = {
  id?: string
  saved?: number
  project: string
  name: string
  tracks: number
  bytes: number
}


function candidates(rows:Version[]) {
  const seen=new Set<string>(), duplicates=new Set<string>()
  for(const row of rows) {
    if(typeof row?.id!=='string'||!versionId.test(row.id)) continue
    if(seen.has(row.id)) duplicates.add(row.id)
    seen.add(row.id)
  }
  return rows.filter(row=>seen.has(row?.id)&&!duplicates.has(row.id)&&row.trashed===undefined&&
    row.template===undefined&&Number.isSafeInteger(row.saved)&&row.saved>0&&row.saved<=8640000000000000)
}

function describe({doc,media}:Snapshot, version?:Version):RecoveryChoice {
  // Use the independently validated copy's title and size. Never print a raw
  // field from a broken index or leak the damaged project's name at startup.
  if(typeof doc.id!=='string'||!doc.id||typeof doc.name!=='string'||doc.name.length>32768||!(media instanceof Map))
    throw Error('Unreadable recovery copy.')
  return {id:version?.id,saved:version?.saved,project:doc.id,name:doc.name,
    tracks:doc.tracks.length,bytes:storageBytes(media)}
}

export async function scanRecovery(source:RecoverySource, signal:AbortSignal,
    progress:(status:string)=>void, found:(item:RecoveryChoice)=>void) {
  signal.throwIfAborted()
  progress('Checking the previous workspace…')
  try {
    const previous=describe(await source.previous())
    signal.throwIfAborted()
    found(previous)
  } catch { signal.throwIfAborted() } // A previous workspace is optional.

  progress('Reading saved versions…')
  let rows:Version[]
  try { rows=candidates(await source.recoveryVersions()) }
  catch { signal.throwIfAborted(); return 'The saved version list is unavailable.' }
  // Read a single snapshot at a time. Do not retain media in the results.
  let skipped=0
  for(const [i,row] of rows.entries()) {
    signal.throwIfAborted()
    progress('Checking version '+(i+1)+' of '+rows.length+'…')
    try {
      const item=describe(await source.version(row.id),row)
      signal.throwIfAborted()
      found(item)
    } catch { signal.throwIfAborted(); skipped++ }
  }
  signal.throwIfAborted()
  return skipped?'Some versions could not be read. Their saved data is untouched.':'Local copy check complete.'
}

export async function recoveryArchive(source:RecoverySource, choice:RecoveryChoice, signal:AbortSignal,
    progress:(status:string)=>void) {
  signal.throwIfAborted()
  progress('Rechecking this copy…')
  let version:Version|undefined
  if(choice.id!==undefined) {
    version=candidates(await source.recoveryVersions()).find(row=>row.id===choice.id && row.saved===choice.saved)
    signal.throwIfAborted()
    if(!version) throw Error('The selected version changed.')
  }
  const snapshot=version?await source.version(version.id):await source.previous()
  signal.throwIfAborted()
  const current=describe(snapshot,version)
  if(current.project!==choice.project||current.name!==choice.name||current.tracks!==choice.tracks||current.bytes!==choice.bytes)
    throw Error('The selected copy changed.')
  progress('Preparing an editable project ZIP…')
  const file=await archiveAsync(snapshot.doc,snapshot.media,signal)
  signal.throwIfAborted()
  progress('Verifying the ZIP and its audio…')
  const verified=await unpack(file,signal)
  signal.throwIfAborted()
  if(verified.doc.id!==current.project||verified.doc.tracks.length!==current.tracks)
    throw Error('Recovery verification failed.')
  return file
}

// Publish one independently verified ZIP. A new identity and channel labels
// keep orphaned samples separate from any existing recording or project.
// Preserve every saved plane at time zero, without guessing track assignment,
// lead-in compensation, a mix, or any samples after a gap.
export async function recordingArchive(read:JournalReader,signal:AbortSignal,progress:(message:string)=>void) {
  signal.throwIfAborted()
  const {sound,blocks,total,stop,speed}=await read(signal,progress)
  signal.throwIfAborted()
  const media:Media=new Map()
  let doc={...blank(),name:'Recovered recording'}
  for(const [i,plane] of sound.planes.entries()) {
    const asset=uid()
    media.set(asset,{...sound,planes:[plane]})
    doc=addTake(doc,asset,'Channel '+(i+1),0,sound.frames)
    doc.tracks[i].muted=i>0
  }
  progress('Preparing a separate recording ZIP…')
  const file=await archiveAsync(doc,media,signal)
  signal.throwIfAborted()
  progress('Verifying each recovered channel…')
  const verified=await unpack(file,signal)
  signal.throwIfAborted()
  if(verified.doc.id!==doc.id || verified.doc.tracks.length!==sound.planes.length ||
      storageBytes(verified.media)!==sound.frames*sound.planes.length*4 ||
      verified.doc.tracks.some((track,i)=>track.muted!==(i>0) || track.clips.length!==1 ||
        track.clips[0].length!==sound.frames || track.clips[0].asset!==doc.tracks[i].clips[0].asset))
    throw Error('Unable to verify the recording ZIP.')
  return {file,blocks,total,stop,speed,frames:sound.frames,channels:sound.planes.length}
}

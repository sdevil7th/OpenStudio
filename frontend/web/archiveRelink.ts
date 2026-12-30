import { checkPlacement } from './clipLanes'
import type { Snapshot } from './library'
import { end, FRAME_LIMIT, framesOf, PROJECT_LIMIT, sourceBytes, storageBytes, TRACK_LIMIT, uid, validate,
  type Media, type Session, type Source } from './session'
import { checkEditFlags } from './shell/clipPolicy'
import { WAV_HEADER } from './stream/containers'
import type { ArchiveEntry as Entry, WaveCheck as Expected } from './archiveInventory'

export interface LostSource {asset:string;expected?:Expected}
interface Need extends LostSource {
  fileName:string
  track:string
  clips:number
  frames:number
}
type Reader=(entry:Omit<Entry,'crc'> & {crc?:number},materialize:boolean,signal?:AbortSignal)=>Promise<Source>
type Backup=(file:Blob,id:string,signal?:AbortSignal)=>Promise<Map<string,Entry>>

function needsFor(doc:Session,media:Media,lost:LostSource[]) {
  if(doc.desktop!==undefined) throw Error('Desktop overdubs must keep their original project link. Open an intact backup instead.')
  if(doc.tracks.length>TRACK_LIMIT || end(doc)>FRAME_LIMIT || doc.tracks.reduce((n,t)=>n+t.clips.length,0)>512)
    throw Error('Project exceeds the track, clip or duration limit.')
  const protectedAssets=new Set<string>()
  for(const cue of doc.cues??[]) {
    if(cue.take) protectedAssets.add(cue.take.asset)
    for(const take of cue.alternates??[]) protectedAssets.add(take.asset)
  }
  const ids=new Set<string>()
  const needs=new Map<string,Need>()
  for(const source of lost) needs.set(source.asset,{
    ...source,fileName:'take-'+source.asset+'.wav',frames:0,track:'',clips:0,
  })
  function source(asset:string,frames:number,track:string) {
    if(!Number.isSafeInteger(frames) || frames<=0 || frames>FRAME_LIMIT) throw Error('Invalid audio bounds.')
    const need=needs.get(asset)
    if(!need) {
      const sound=media.get(asset)
      if(!sound || framesOf(sound)<frames) throw Error('Project audio is shorter than its clips.')
      return
    }
    need.track ||= track.slice(0,120)
    need.frames=Math.max(need.frames,frames)
    need.clips++
  }
  for(const track of doc.tracks) {
    checkPlacement(track)
    for(const c of track.clips) {
      checkEditFlags(c,false)
      if(ids.has(c.id) || c.length<1 || ![c.start,c.length,c.offset].every(v=>Number.isSafeInteger(v)&&v>=0))
        throw Error('Invalid project clip.')
      ids.add(c.id)
      source(c.asset,c.offset+c.length,track.name)
      if(c.locked || c.pattern || c.processing || c.warpSource || doc.pads?.some(p=>p?.id===c.id))
        protectedAssets.add(c.asset)
      if(c.processing) {
        protectedAssets.add(c.processing.dry)
        source(c.processing.dry,c.processing.offset+c.offset+c.length,track.name)
      }
    }
  }
  for(const need of needs.values()) {
    if(!need.clips || need.expected && need.expected.bytes<WAV_HEADER+need.frames*4*(need.expected.fingerprint?.channels??1))
      throw Error('Invalid project source bounds.')
    // Never silently reassign sign-off, locked material or editable recipes
    // when the original entry and its checksum are both absent.
    if(!need.expected && protectedAssets.has(need.asset))
      throw Error('A protected or linked source has no checksum. Open an intact backup instead.')
  }
  return [...needs.values()]
}

const limitMessage='The recovered project would exceed 1 GiB of audio.'

/** A private import draft. Nothing is committed to the workspace until
 * every needed source has passed validation and the user confirms. */
export class ArchiveRelink {
  readonly needs:readonly Need[]
  readonly title:string
  private readonly selected=new Map<string,{sound:Source;from:string}>()
  private busy=false
  private readonly originalBytes:number

  constructor(private readonly doc:Session,private readonly retained:Media,lost:LostSource[],
    private readonly decode:Reader,private readonly backup:Backup) {
    this.needs=needsFor(doc,retained,lost)
    this.title=doc.name.slice(0,120)
    this.originalBytes=storageBytes(retained)
    if(this.reserved()>PROJECT_LIMIT) throw Error(limitMessage)
  }

  get count() {return this.selected.size}
  get unverified() {return this.needs.some(need=>!need.expected)}
  chosen(asset:string) {return this.selected.get(asset)?.from}
  clear(asset:string) {
    if(!this.busy) this.selected.delete(asset)
  }

  // Reserve a minimum for every outstanding item before allocating any
  // decoded planes. Unknown channel counts must fit at least mono.
  private reserved() {
    let total=this.originalBytes
    for(const need of this.needs) {
      const selected=this.selected.get(need.asset)
      if(selected) total+=sourceBytes(selected.sound)
      else total+=need.expected ? need.expected.bytes-WAV_HEADER : need.frames*4
    }
    return total
  }

  // A selected WAV resolves one row. A selected backup supplies only still
  // missing IDs and commits the batch atomically after all checks succeed.
  async choose(file:File,asset:string|null,signal?:AbortSignal) {
    if(this.busy) throw Error('Wait for the current check.')
    this.busy=true
    try {
      signal?.throwIfAborted()
      const entries=asset===null ? await this.backup(file,this.doc.id,signal) : undefined
      const staged=new Map<string,{sound:Source;from:string}>()
      let bytes=this.reserved()
      for(const need of this.needs) {
        if(this.selected.has(need.asset)) continue
        const donor=entries?.get(need.asset)
        if(!donor && need.asset!==asset) continue
        if(!donor && file.name!==need.fileName) throw Error('Choose '+need.fileName+' from a trusted backup.')
        const payload=donor?.payload??file
        if(need.expected && (payload.size!==need.expected.bytes || donor && donor.crc!==need.expected.crc))
          throw Error(need.fileName+' does not match the damaged entry.')
        if(payload.size<WAV_HEADER+need.frames*4 || payload.size>WAV_HEADER+FRAME_LIMIT*8)
          throw Error('Check the length of '+need.fileName+'.')
        if(!need.expected) bytes+=payload.size-WAV_HEADER-need.frames*4
        if(bytes>PROJECT_LIMIT) throw Error(limitMessage)
        signal?.throwIfAborted()
        const original=need.expected?.fingerprint, supplied=donor?.fingerprint
        if(original && supplied && (original.channels!==supplied.channels ||
            original.pages.length!==supplied.pages.length || original.pages.some((hash,i)=>hash!==supplied.pages[i])))
          throw Error(need.fileName+' does not match the source inventory.')
        const sound=await this.decode({payload,crc:need.expected?.crc??donor?.crc,
          fingerprint:original??supplied},false,signal)
        if(framesOf(sound)<need.frames) throw Error(need.fileName+' is too short for the saved clips.')
        staged.set(need.asset,{sound,from:file.name})
      }
      signal?.throwIfAborted()
      if(!staged.size) throw Error('No outstanding audio matched. Choose another backup or the original WAV.')
      for(const [id,item] of staged) this.selected.set(id,item)
    } finally {
      this.busy=false
    }
  }

  recover(confirmed=false):Snapshot {
    if(this.busy || this.count!==this.needs.length) throw Error('Relink every missing source first.')
    if(this.unverified && !confirmed) throw Error('Confirm the missing sources before opening.')
    const media=new Map(this.retained)
    for(const [id,item] of this.selected) media.set(id,item.sound)
    const doc={...this.doc,id:uid(),name:this.title+' · Recovered'}
    validate(doc,media)
    return {doc,media}
  }
}

import type {ProjectComparison} from './creator/listeningSource'
import { kitLimit, metadata, parseKit, type Release } from './creator/releases'

export const versionKey='openstudio.artist-versions.v1'
export const maxVersions=12
export interface ReleaseVersion {at:number; release:Release; projectStamp?:string}

export function compareVersion(item:ReleaseVersion,project:ProjectComparison){
  if(!item.projectStamp)return 'unlinked'
  if(item.projectStamp===project.stamp)return 'match'
  if(item.projectStamp===project.legacy)return 'legacy'
  return 'different'
}

export function readVersions(raw:string|null):ReleaseVersion[] {
  if(raw===null) return []
  const invalid='Cannot read release versions. Review this browser’s storage or clear artist data in Safety.'
  if(raw.length>49152) throw Error(invalid)
  const data:unknown=JSON.parse(raw)
  if(!Array.isArray(data) || data.length>maxVersions) throw Error(invalid)
  const ids=new Set<number>()
  return data.map(item=>{
    if(!item || typeof item!=='object' || Object.keys(item).some(k=>!['at','release','projectStamp'].includes(k)) ||
      ('projectStamp' in item && (typeof item.projectStamp!=='string' || !/^[0-9a-f]{64}$/.test(item.projectStamp))) ||
      !Number.isSafeInteger(item.at) || item.at<=0 || item.at>8640000000000000 || ids.has(item.at) ||
      !item.release || typeof item.release!=='object' ||
      Object.keys(item.release).some(key=>!['artist','title','link','credits','tags'].includes(key))) throw Error(invalid)
    ids.add(item.at)
    return {at:item.at,release:metadata(item.release),...(item.projectStamp && {projectStamp:item.projectStamp})}
  })
}

// New versions start with only public-facing text. A later explicit action
// may attach an opaque, local document fingerprint outside the release.
export function addVersion(history:ReleaseVersion[],draft:Release,now=Date.now()) {
  const release=metadata(draft)
  if(history.some(v=>JSON.stringify(v.release)===JSON.stringify(release)))
    throw Error('These release details already have a version.')
  if(history.length>=maxVersions) throw Error('Delete a local version to make room.')
  const at=Math.max(now,...history.map(v=>v.at+1))
  // Recheck after monotonic timestamp assignment, including near the
  // maximum supported Date and after normalization of the field values.
  return readVersions(JSON.stringify([{at,release},...history]))
}

// A kit restores only reviewed text. A project reference, permissions and
// release history from another browser must never be inferred from it.
export async function reviewVersionKit(file:File){
  if(!file.size||file.size>kitLimit)throw Error('Choose a release kit up to 8 KiB.')
  try {
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    return parseKit(raw)
  }catch{
    throw Error('Choose a valid OpenStudio release kit (v1 JSON) without private fields.')
  }
}

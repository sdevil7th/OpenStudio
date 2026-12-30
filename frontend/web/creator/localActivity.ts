import {compareVersion,readVersions,versionKey,type ReleaseVersion} from '../releaseVersions'
import {writeArtist} from './artistStorage'
import type {ListeningSource,ProjectComparison} from './listeningSource'
import {kitContent,type Release} from './releases'

export type ComparisonResult=ReturnType<typeof compareVersion>|'missing'|'ambiguous'

export function compareReleases(rows:Release[],saved:ReleaseVersion[],project:ProjectComparison):ComparisonResult[]{
  const kits=saved.map(item=>({key:kitContent(item.release),item}))
  return rows.map(row=>{
    const key=kitContent(row)
    const matching=kits.filter(entry=>entry.key===key)
    if(!matching.length)return 'missing'
    if(matching.length>1)return 'ambiguous'
    return compareVersion(matching[0].item,project)
  })
}

// Give the room only a local comparison callback. No document, digest,
// private titles or saved versions reach its state or its request payload.
export function localActivity({revision,projectStamp}:Pick<ListeningSource,'revision'|'projectStamp'>){
  return {
    revision,
    async check(rows:Release[]){
      const project=await projectStamp()
      return writeArtist(()=>{
        const saved=readVersions(localStorage.getItem(versionKey))
        return compareReleases(rows,saved,project)
      })
    },
  }
}
export type LocalActivity=ReturnType<typeof localActivity>

export type LinkCounts={likes:number;comments:number;unread:number}

// Summarize this visible page, never hidden rows, ambiguous kits or a title
// alone. A legacy exact match remains eligible until deliberately relinked.
export function matchedActivity(status:ComparisonResult[],rows:{activity?:LinkCounts}[]){
  if(status.length!==rows.length)return
  const result={links:0,likes:0,replies:0,unread:0}
  for(const [i,comparison] of status.entries()){
    if(comparison!=='match'&&comparison!=='legacy')continue
    const row=rows[i].activity
    if(!row||![row.likes,row.comments,row.unread].every(n=>Number.isSafeInteger(n)&&n>=0)||row.unread>row.comments)return
    result.links++
    result.likes+=row.likes
    result.replies+=row.comments
    result.unread+=row.unread
    if(!Object.values(result).every(Number.isSafeInteger))return
  }
  return result
}

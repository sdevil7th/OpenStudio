import {healthyIndex, versionId, type Version} from './projectLibrary'
import {storageBytes, type Media, type Session} from './session'

// Inactive workspaces have unique storage tokens, separate from the song ID.
// Only their metadata is loaded to populate the switcher.
export interface ProjectSwap {
  from:string
  park:string
  resume?:string
}

export function openProjects(raw:unknown,versions?:unknown):Version[] {
  if(raw===undefined)return []
  if(!healthyIndex(raw) || raw.some(v=>!v.project||v.trashed||v.template||v.copy) ||
      new Set(raw.map(v=>v.project)).size!==raw.length)
    throw Error('The open project list needs recovery. All local copies were kept.')
  if(versions!==undefined && raw.length){
    const active=new Set(raw.map(v=>v.id))
    if(!healthyIndex(versions) || versions.some(v=>active.has(v.id)))
      throw Error('Open projects overlap with saved versions. All local copies were kept.')
  }
  return raw
}

export function swapProjects(rows:Version[], target:Session, source:Session|undefined,
    media:Media, swap:ProjectSwap, now:number) {
  const selected=rows.find(row=>row.id===swap.resume)
  if(!source || source.id!==swap.from || source.id===target.id ||
      !versionId.test(swap.park) || rows.some(v=>v.project===source.id || v.id===swap.park) ||
      (swap.resume!==undefined ? !selected || selected.project!==target.id ||
        selected.name!==target.name : rows.some(v=>v.project===target.id)))
    throw Error('Open projects changed. Reopen the switcher to choose a project.')
  const saved:Version={id:swap.park,project:source.id,name:source.name,saved:now,size:storageBytes(media)}
  return openProjects([saved,...rows.filter(v=>v!==selected)])
}

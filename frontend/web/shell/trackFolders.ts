import type {Track} from '../session'

// A path describes visual membership, never signal flow. It is attached to
// the row so deleting the last clip on a neighbouring row cannot orphan it.
// Folder headings are derived, not extra audio channels or export targets.
export const folderDepth=4
export const folderNameLimit=40
type Subtree={folder:'rename';from:string[];name:string}|{folder:'move';from:string[];parent:string[]}|{folder:'dissolve';from:string[]}
export type FolderEdit={folder:string[];from?:string[]}|{spacer:boolean}|Subtree

function validName(value:unknown) {
  return typeof value==='string' && value.length>0 && value.length<=folderNameLimit &&
    value===value.trim() && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069/›]/.test(value)
}

export function checkPath(path:unknown):asserts path is string[] {
  if(!Array.isArray(path)||!path.length||path.length>folderDepth||
      !Array.from(path).every(validName)||new Set(path).size!==path.length)
    throw Error('Use up to four distinct folder names per path, each 1–40 characters without / or ›.')
}

export function checkLayout(row:{folderPath?:unknown;spacer?:unknown},desktop:boolean) {
  if(row.folderPath!==undefined)checkPath(row.folderPath)
  if(row.spacer!==undefined && row.spacer!==true)throw Error('Invalid track spacer.')
  if(desktop && (row.spacer||row.folderPath))throw Error('The desktop reference cannot be placed in a track folder or spaced.')
}

export function inFolder(track:Track,path:string[]) {
  return path.every((name,i)=>track.folderPath?.[i]===name)
}

export function commonFolder(tracks:Track[]) {
  const path=tracks[0]?.folderPath?.slice()??[]
  for(const row of tracks)while(path.length && !inFolder(row,path))path.pop()
  return path
}

export function folders(tracks:Track[]) {
  const entries=new Map<string,{path:string[];ids:string[]}>()
  const headings=tracks.map((track,i)=>{
    const list:{path:string[];ids:string[]}[]=[]
    track.folderPath?.forEach((_,index)=>{
      const path=track.folderPath!.slice(0,index+1), key=JSON.stringify(path)
      const folder=entries.get(key)??{path,ids:[]}
      folder.ids.push(track.id)
      entries.set(key,folder)
      // A move may separate members. Repeat the heading on re-entry,
      // without splitting the folder, including its compact/expand control.
      if(!i || !inFolder(tracks[i-1],path))list.push(folder)
    })
    return list
  })
  return {headings,all:[...entries.values()]}
}

// Existing names accepted by the project reader remain readable. Only new
// names must have visible content, including in non-Latin scripts.
function checkNewName(name:string){
  if(!validName(name)||!name.replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim()||/\p{Bidi_Control}/u.test(name))
    throw Error('Use a visible folder name of 1–40 characters without / or ›.')
}

// Moving tracks into a destination is different from moving a folder:
// the folder itself must survive, even when all tracks live in its children.
// Dissolving one level promotes children only if no sibling would swallow one.
function subtreeTarget(tracks:Track[],chosen:Set<Track>,action:Subtree) {
  const {from}=action
  const parent=from.slice(0,-1)
  if(action.folder==='dissolve'){
    for(const member of chosen){
      const child=member.folderPath?.[from.length]
      if(child&&tracks.some(t=>!chosen.has(t)&&inFolder(t,[...parent,child])))
        throw Error('A child folder already exists at that level. Rename one of them first.')
    }
    return parent
  }
  let destination:string[]
  if(action.folder==='move'){
    if(!Array.isArray(action.parent)||action.parent.length)checkPath(action.parent)
    if(!tracks.some(t=>inFolder(t,action.parent)))throw Error('The destination folder is no longer available.')
    if(from.every((part,i)=>action.parent[i]===part))throw Error('Choose a parent outside this folder.')
    destination=[...action.parent,from[from.length-1]]
  }else if(action.folder==='rename'){
    checkNewName(action.name)
    destination=[...parent,action.name]
  }else throw Error('Choose a folder action.')
  checkPath(destination)
  if(tracks.some(t=>!chosen.has(t)&&inFolder(t,destination)))
    throw Error('A folder with this name already exists there. Choose another name or parent.')
  return destination
}

export function organize(tracks:Track[],selected:Track[],action:FolderEdit) {
  const chosen=new Set(selected)
  let prefix=commonFolder(selected),target:string[]=[]
  if('folder' in action) {
    const from=action.from
    if(from!==undefined||typeof action.folder==='string'){
      // Selecting A explicitly must retain B even if all A's members live
      // inside A › B. Check that the selected subtree is still complete.
      checkPath(from)
      if(tracks.some(t=>inFolder(t,from)!==chosen.has(t)))throw Error('Folder members changed. Select the folder again.')
      prefix=from
    }
    if(action.folder==='dissolve'||action.folder==='move'||action.folder==='rename')target=subtreeTarget(tracks,chosen,action)
    else {
      if(!Array.isArray(action.folder)||action.folder.length)checkPath(action.folder)
      target=action.folder
      if(target.length&&!tracks.some(t=>inFolder(t,target)))checkNewName(target[target.length-1])
    }
  } else if(typeof action.spacer!=='boolean')throw Error('Choose a spacer setting.')
  return tracks.map(t=>{
    if(!chosen.has(t))return t
    const next={...t}
    if('spacer' in action) {
      if(!!t.spacer===action.spacer)return t
      if(action.spacer)next.spacer=true
      else delete next.spacer
    } else {
      // Rebase only the shared prefix. Moving a parent keeps its nested
      // folders intact, even when some members occupy nonadjacent rows.
      const path=[...target,...(t.folderPath?.slice(prefix.length)??[])]
      if(path.length===(t.folderPath?.length??0)&&inFolder(t,path))return t
      if(path.length) {
        checkPath(path)
        next.folderPath=path
      } else delete next.folderPath
    }
    return next
  })
}

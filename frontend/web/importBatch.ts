import {addTake, bounded, BYTE_LIMIT, end, framesOf, sourceBytes, storageBytes, TRACK_LIMIT, FRAME_LIMIT, uid, type Source} from './session'
import type {Snapshot} from './library'

interface Entry {id:string; file:string; name:string}
export type ImportItem=Entry&({source:Source; error?:never}|{error:string;source?:never})
export type Stage={items:ImportItem[];workspace:Snapshot;position:number;budget:number}
export type Placement='cursor'|'start'|'end'
type Decoder=(file:File,signal:AbortSignal)=>Promise<Source>

// Keep the original immutable. An undecodable, cancelled or oversized file
// can never publish the files that happened to precede it.
export async function stageFiles(files:File[],workspace:Snapshot,position:number,budget:number,signal:AbortSignal,
    decode:Decoder,progress:(pct:number)=>void):Promise<Stage> {
  if(!files.length||files.length>TRACK_LIMIT) throw Error('Choose 1 to '+TRACK_LIMIT+' files at a time.')
  if(workspace.doc.tracks.length>=TRACK_LIMIT) throw Error('Free a track before importing.')
  const media=new Map(workspace.media)
  const items:ImportItem[]=[]
  let remaining=budget-storageBytes(media)
  for(const f of files){
    signal.throwIfAborted()
    const entry={id:uid(),file:f.name,name:f.name.replace(/\.[^.]+$/,'').slice(0,100)||'Imported audio'}
    try {
      const data=await decode(f,signal)
      signal.throwIfAborted()
      if(!framesOf(data)||framesOf(data)>FRAME_LIMIT) throw Error('Choose audio up to 30 minutes long.')
      const bytes=sourceBytes(data)
      if(bytes>remaining) {
        if(budget===BYTE_LIMIT && bytes>budget)
          throw Error('This window allows 64 MiB of decoded audio per project. Try a shorter clip or open a regular window if browsing privately.')
        throw Error(files.length===1
          ? 'Not enough project space. Try a shorter clip or a new project.'
          : 'Not enough project space. Import fewer files or shorten this clip.')
      }
      const source=bounded(data,media)
      media.set(entry.id,source)
      remaining-=sourceBytes(source)
      items.push({...entry,source})
    } catch(error) {
      signal.throwIfAborted()
      if(files.length===1) throw error
      items.push({...entry,error:error instanceof Error?error.message:'Could not decode audio.'})
    }
    progress(Math.round(items.length/files.length*100))
  }
  return {items,workspace,position,budget}
}

export function arrange(stage:Stage,items:ImportItem[],placement:Placement,sequential:boolean){
  const media=new Map(stage.workspace.media)
  let doc=stage.workspace.doc
  let frame=placement==='cursor'?stage.position:placement==='start'?0:end(doc)
  const count=items.filter(item=>item.source).length
  if(!count) throw Error('Choose at least one readable audio file.')
  if(count+doc.tracks.length>TRACK_LIMIT) throw Error('Include at most '+(TRACK_LIMIT-doc.tracks.length)+' tracks.')
  const clips:string[]=[]
  for(const item of items){
    if(!item.source) continue
    if(media.has(item.id)) throw Error('Source ID conflict. Choose the files again.')
    const frames=framesOf(item.source)
    doc=addTake(doc,item.id,item.name,frame,frames)
    clips.push(doc.tracks.at(-1)!.clips[0].id)
    media.set(item.id,item.source)
    if(sequential) frame+=frames
  }
  if(storageBytes(media)>stage.budget) throw Error('The selected files exceed this project’s audio limit.')
  // Avoid revalidating every instrument pattern on every checkbox change.
  // The command path fully validates the accepted snapshot before saving.
  if(end(doc)>FRAME_LIMIT) throw Error('Move the import earlier or choose fewer files to stay within 30 minutes.')
  if(doc.tracks.reduce((n,t)=>n+t.clips.length,0)>512) throw Error('Free clip slots before importing (512 maximum).')
  return {snapshot:{doc,media},last:clips.at(-1)!,partial:stage.items.some(item=>!!item.error)}
}

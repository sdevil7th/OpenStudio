import {readWithDeadline} from '../readWithDeadline'
import type {CommandManager} from '../../src/store/commands/CommandManager'
import {linkMetadata,recall,remember,validSegments,type PictureLink,type PictureSegment} from './pictureSync'

export function splitPicture(rows:readonly PictureSegment[],index:number,at:number,length:number){
  const cut=rows[index]
  if(!cut||!validSegments(rows,length))throw Error('Check the current picture edits.')
  if(rows.length>=32)throw Error('Keep at most 32 picture segments.')
  const point=cut.trim.from+(at-cut.at)
  if(!Number.isSafeInteger(at)||point<=cut.trim.from||point>=cut.trim.to)
    throw Error('Choose a split strictly inside this segment.')
  const next=rows.slice()
  next.splice(index,1,{at:cut.at,trim:{from:cut.trim.from,to:point}},{at,trim:{from:point,to:cut.trim.to}})
  if(!validSegments(next,length))throw Error('Split within the project timeline.')
  return next
}

export function segmentAt(rows:readonly PictureSegment[],frame:number){
  return rows.find(c=>frame>=c.at&&frame-c.at<c.trim.to-c.trim.from)
}

// Local source identity for edit lists. Hash the ordered 4 MiB page digests
// rather than attempting to hold a whole movie in a phone's address space.
export async function pictureIdentity(file:Blob,signal:AbortSignal,progress?:(percent:number)=>void) {
  const check=<T>(read:()=>Promise<T>)=>readWithDeadline(read,15000,
    ()=>Error('Video verification timed out. Reopen the local file and try again.'),signal)
  const page=4*1024*1024,count=Math.ceil(file.size/page)
  if(!Number.isSafeInteger(file.size)||file.size<=0||count>262144)
    throw Error('Choose a local video up to 1 TiB to edit segments.')
  const hashes=new Uint8Array(count*32)
  let shown=-1
  for(let i=0;i<count;i++){
    signal.throwIfAborted()
    const start=i*page,end=Math.min(start+page,file.size)
    const bytes=await check(()=>file.slice(start,end).arrayBuffer())
    signal.throwIfAborted()
    if(bytes.byteLength!==end-start)throw Error('Video changed. Choose the original again.')
    hashes.set(new Uint8Array(await check(()=>crypto.subtle.digest('SHA-256',bytes))),i*32)
    signal.throwIfAborted()
    const percent=Math.floor(100*(i+1)/count)
    if(percent!==shown){shown=percent;progress?.(percent)}
  }
  signal.throwIfAborted()
  const index=await check(()=>crypto.subtle.digest('SHA-256',hashes))
  signal.throwIfAborted()
  return Array.from(new Uint8Array(index),b=>b.toString(16).padStart(2,'0')).join('')
}

// This command stack is scoped to one live File, not the synced project.
// Unlink or replace retires it. Undo never restores permission to remember.
export function rememberEdit(history:CommandManager,project:string,before:PictureLink,after:PictureLink,
    show:(next:PictureLink)=>void) {
  if(after.file!==before.file||JSON.stringify(linkMetadata(before))===JSON.stringify(linkMetadata(after)))return
  function restore(expected:PictureLink,next:PictureLink){
    const saved=recall(project)
    if(saved){
      if(JSON.stringify(saved)!==JSON.stringify(linkMetadata(expected)))
        throw Error('The local video link changed. Check the reference before undoing.')
      remember(project,next)
    }
    show(next)
  }
  history.push({type:'picture.edit',description:'Edit picture segments',timestamp:Date.now(),
    execute:()=>restore(before,after),undo:()=>restore(after,before)})
}

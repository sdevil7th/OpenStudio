import type {Release} from './releases'
import type {LinkCounts} from './localActivity'

type VisibleLink=Omit<Release,'artist'>&{
  id:string;owner:string;profile:{id:string};expires?:number|null;activity?:LinkCounts
}
// No file-derived text, addresses, account IDs or individual responses leave
// the parser. The caller supplies titles from its current authorized page.
export type HistoricalCount={index:number;likes:number;replies:number}
const limit=4*1024*1024
const id=(value:unknown):value is string=>typeof value==='string'&&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
const object=(value:unknown):value is Record<string,unknown>=>
  !!value&&typeof value==='object'&&!Array.isArray(value)
const count=(value:unknown,max:number):value is number=>
  typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=max

function invalid():never {
  throw Error('Use an unedited room data export with link counts from this account.')
}

export async function readRoomHistory(file:Blob,owner:string,visible:readonly VisibleLink[],
  current:()=>boolean):Promise<HistoricalCount[]>{
  if(!file.size||file.size>limit)throw Error('Choose a room JSON export up to 4 MiB.')
  const bytes=await file.arrayBuffer()
  if(!current())return []
  if(bytes.byteLength!==file.size)invalid()
  let data:unknown
  try {data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch {invalid()}
  if(!id(owner)||!object(data)||!object(data.profile)||data.profile.id!==owner||
    !object(data.activity)||!Array.isArray(data.releases)||data.releases.length>500||
    !Array.isArray(data.releaseActivity)||data.releaseActivity.length>500)invalid()

  const releases=new Map<string,Record<string,unknown>>()
  for(const row of data.releases){
    if(!object(row)||!id(row.id)||releases.has(row.id)||
      (row.expires!==null&&!count(row.expires,Number.MAX_SAFE_INTEGER)))invalid()
    releases.set(row.id,row)
  }
  // Moderated releases can be present in releases but absent from activity.
  // Require each aggregate to have one exact owner-record in the same export.
  const activity=new Map<string,{likes:number;replies:number}>()
  let likes=0,replies=0
  for(const row of data.releaseActivity){
    if(!object(row)||!id(row.track)||activity.has(row.track)||!releases.has(row.track)||
      releases.get(row.track)?.expires!==row.expires||
      !count(row.likes,24)||!count(row.comments,20)||!count(row.unread,row.comments))invalid()
    activity.set(row.track,{likes:row.likes,replies:row.comments})
    likes+=row.likes
    replies+=row.comments
  }
  if(activity.size!==data.activity.links||likes!==data.activity.likes||
    replies!==data.activity.comments||replies>2000)invalid()

  const results:HistoricalCount[]=[]
  const seen=new Set<string>()
  for(const [index,row] of visible.entries()){
    if(row.owner!==owner||row.profile.id!==owner||!row.activity)continue
    if(seen.has(row.id))invalid()
    seen.add(row.id)
    const saved=releases.get(row.id),counts=activity.get(row.id)
    if(saved&&counts&&saved.title===row.title&&saved.link===row.link&&
      saved.credits===(row.credits??'')&&saved.tags===(row.tags??'')&&
      saved.expires===(row.expires??null))results.push({index,...counts})
  }
  return results
}

// Only compare counts over the exact intersection found by readRoomHistory.
// Whole-export totals and room-wide activity can cover different sets of links.
export function historySummary(owner:string,visible:readonly VisibleLink[],matches:readonly HistoricalCount[]){
  if(!matches.length)return
  let fileLikes=0,fileReplies=0,roomLikes=0,roomReplies=0
  const ids=new Set<string>()
  for(const match of matches){
    const row=visible[match.index],current=row?.activity
    if(!current||row.owner!==owner||row.profile.id!==owner||ids.has(row.id)||
      !count(match.likes,24)||!count(match.replies,20)||
      !count(current.likes,24)||!count(current.comments,20)||!count(current.unread,current.comments))invalid()
    ids.add(row.id)
    fileLikes+=match.likes
    fileReplies+=match.replies
    roomLikes+=current.likes
    roomReplies+=current.comments
  }
  return {fileLikes,fileReplies,roomLikes,roomReplies,likesDelta:roomLikes-fileLikes,repliesDelta:roomReplies-fileReplies}
}

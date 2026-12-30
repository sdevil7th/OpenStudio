import {describe,expect,it,vi} from 'vitest'
import {historySummary,readRoomHistory} from './roomHistory'

const owner=crypto.randomUUID(),other=crypto.randomUUID()
const release={id:crypto.randomUUID(),title:'A',credits:'Studio',tags:'live',link:'https://soundcloud.com/test/private',expires:null}
const hidden={...release,id:crypto.randomUUID(),title:'Invisible',link:'https://soundcloud.com/test/hidden'}
const reactions={track:release.id,likes:3,comments:2,unread:1,expires:null}
const row={...release,owner,profile:{id:owner},activity:{likes:1,comments:0,unread:0}}
const mine={profile:{id:owner,bio:'Private'},activity:{links:2,likes:12,comments:14},
  releases:[hidden,release],releaseActivity:[reactions,{...reactions,track:hidden.id,likes:9,comments:12}],
  comments:[{body:'Private reply'}],connections:[{peer:other}],reports:[{message:'Confidential'}]}
const file=(record:unknown)=>new Blob([JSON.stringify(record)])
const read=(record:unknown,rows=[row])=>readRoomHistory(file(record),owner,rows,()=>true)

describe('reading private activity offline',()=>{
  it('returns only previous counts by index, never private data or hidden rows',async()=>{
    expect(await read(mine,[{...row,id:other},row])).toStrictEqual([{index:1,likes:3,replies:2}])
    expect(await read(mine,[])).toEqual([])
    const moderated={...mine,activity:{links:0,likes:0,comments:0},releaseActivity:[]}
    expect(await read(moderated)).toEqual([])
  })
  it('matches exact active ownership and listing identity, including expiry',async()=>{
    for(const patch of [{owner:other},{profile:{id:other}},{id:other},{activity:undefined},
      {title:'Other'},{link:hidden.link},{credits:'Other'},{tags:''},{expires:123}]){
      expect(await readRoomHistory(file(mine),owner,[{...row,...patch}],()=>true)).toEqual([])
    }
    await expect(read(mine,[row,row])).rejects.toThrow(/export/)
  })
  it('rejects ambiguous, impossible and inconsistent exports',async()=>{
    for(const patch of [{profile:{id:other}},{activity:{...mine.activity,comments:15}},
      {releases:[...mine.releases,hidden]},{releases:Array(501).fill(release)},
      {releaseActivity:[...mine.releaseActivity,reactions]},
      ...[{track:other},{expires:23},{likes:25},{comments:21},{unread:3},{likes:-1},{likes:1.2},
        {comments:'2'}].map(change=>({releaseActivity:[{...reactions,...change},mine.releaseActivity[1]]}))]){
      await expect(read({...mine,...patch})).rejects.toThrow(/export/)
    }
  })
  it('caps work before reading, refuses invalid UTF-8 and retires late reads before decoding',async()=>{
    const readBytes=vi.fn()
    const huge={size:4194305,arrayBuffer:readBytes} as unknown as Blob
    await expect(readRoomHistory(huge,owner,[row],()=>true)).rejects.toThrow(/4 MiB/)
    expect(readBytes).not.toHaveBeenCalled()
    const broken=new Blob([Uint8Array.of(0xff)])
    await expect(readRoomHistory(broken,owner,[row],()=>true)).rejects.toThrow(/export/)
    expect(await readRoomHistory(broken,owner,[row],()=>false)).toEqual([])
  })
})

describe('private history totals',()=>{
  it('counts only exact matches on this page, independently of whole-export totals and unrelated links',async()=>{
    const unrelated={...row,id:other,activity:{likes:20,comments:20,unread:15}}
    const visible=[unrelated,row]
    expect(historySummary(owner,visible,await read(mine,visible))).toStrictEqual({
      fileLikes:3,fileReplies:2,roomLikes:1,roomReplies:0,likesDelta:-2,repliesDelta:-2,
    })
    const both=[{...row,...hidden,activity:{likes:15,comments:14,unread:0}},...visible]
    expect(historySummary(owner,both,await read(mine,both))).toStrictEqual({
      fileLikes:12,fileReplies:14,roomLikes:16,roomReplies:14,likesDelta:4,repliesDelta:0,
    })
    expect(historySummary(owner,[unrelated],await read(mine,[unrelated]))).toBeUndefined()
  })
  it('refuses invalid current totals and mismatched, stale or duplicate rows',async()=>{
    const matches=await read(mine)
    for(const patch of [{likes:25},{likes:-1},{comments:21},{comments:1.2},{unread:1}]){
      const invalid={...row,activity:{...row.activity,...patch}}
      expect(()=>historySummary(owner,[invalid],matches)).toThrow(/export/)
    }
    for(const changed of [[],[{...row,owner:other}],[{...row,profile:{id:other}}]]){
      expect(()=>historySummary(owner,changed,matches)).toThrow(/export/)
    }
    expect(()=>historySummary(owner,[row],[...matches,...matches])).toThrow(/export/)
  })
})

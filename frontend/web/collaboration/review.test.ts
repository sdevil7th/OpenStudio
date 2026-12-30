import { afterEach, expect, it, vi } from 'vitest'
import { addTake, blank, RATE } from '../session'
import { checkNote, maxNotes, note, reviewed, ReviewLog, timelineId } from './review'
import { ReviewChannel, type RoomStatus } from './reviewChannel'

const timeline='a'.repeat(64)
const doc=()=>addTake(blank(),'source','Private',0,7*RATE)
function memory() {
  let value:string|null=null
  return {
    getItem:()=>value,
    setItem:(_key:string,data:string)=>{value=data},
    removeItem:()=>{value=null},
  }
}
function endpoint(store=memory()) {
  const log=new ReviewLog(timeline,7*RATE,store)
  let status:RoomStatus|undefined
  const output:string[]=[]
  const channel={readyState:'open',bufferedAmount:0,close:vi.fn(),
    send:(s:string)=>output.push(s)} as unknown as RTCDataChannel
  const room=new ReviewChannel(channel,log,s=>{status=s})
  const receive=(value:unknown)=>channel.onmessage?.call(channel,{data:value} as MessageEvent)
  const deliver=(value:unknown)=>receive(JSON.stringify(value))
  channel.onopen?.call(channel,new Event('open'))
  return {log,channel,room,receive,deliver,output,get status(){return status!}}
}
function active(store?:ReturnType<typeof memory>) {
  const fixture=endpoint(store)
  fixture.room.confirm()
  const confirmation=fixture.output.shift()
  expect(JSON.parse(confirmation!)).toEqual({confirm:'OpenStudio live review 1'})
  fixture.receive(confirmation)
  expect(fixture.status.phase).toBe('matching')
  fixture.receive(fixture.output.shift())
  expect(fixture.status.phase).toBe('live')
  return fixture
}
afterEach(()=>vi.useRealTimers())

it('discloses only the comparison after both agree, and never accepts premature messages',()=>{
  const a=endpoint(),b=endpoint()
  expect(a.output).toEqual([])
  a.room.confirm()
  b.receive(a.output.shift())
  expect(a.status.phase).toBe('waiting')
  expect(b.output).toEqual([])
  b.deliver({note:note(12,'Denied')})
  expect(b.status.phase).toBe('closed')
  expect(b.log.rows).toHaveLength(0)
  expect(b.output).toEqual([])
  a.room.close()
})
it('exchanges only timing metadata and binds a review to a particular arrangement and tempo history',async()=>{
  const session=doc(),id=await timelineId(session)
  expect(await timelineId({...session,name:'Edited',notes:'Private',master:.3})).toBe(id)
  expect(await timelineId({...session,id:'another'})).not.toBe(id)
  expect(await timelineId({...session,tempoMarkers:[{id:'speed',frame:1,tempo:100}]})).not.toBe(id)
  const log=new ReviewLog(id,RATE*7,memory())
  const m=note(111,'Moment'),r=note(40,'Region',80)
  log.add(m,false);log.add(r,true)
  const added=await reviewed(session,log,new Set([m.id,r.id]))
  expect(added.markers?.map(c=>[c.name,c.from,c.to])).toEqual([['Region',40,80],['Moment',111,undefined]])
  expect(session.markers).toBeUndefined()
  expect(added.tracks).toBe(session.tracks)
  await expect(reviewed(added,log,new Set([m.id]))).rejects.toThrow(/already/)
  await expect(reviewed({...session,tempo:90},log,new Set([r.id]))).rejects.toThrow(/timeline/)
  session.tracks[0].clips[0].offset++
  expect(await timelineId(session)).not.toBe(id)
})
it('keeps pending and received notes through a lost receipt, supports manual retry and deduplicates delivery',()=>{
  vi.useFakeTimers()
  const first=memory(),second=memory(),a=active(first),b=active(second)
  const p=note(120,'Retain this')
  a.room.send(p)
  b.receive(a.output.shift())
  expect(b.log.rows).toEqual([{item:p,state:'received'}])
  expect(b.output).toEqual([JSON.stringify({saved:p.id})])
  b.room.close()
  vi.advanceTimersByTime(21000)
  expect(a.status.phase).toBe('closed')
  const c=active(first),d=active(second)
  expect(c.log.rows[0].state).toBe('pending')
  expect(c.output).toEqual([])
  c.room.send(c.log.rows[0].item,true)
  expect(()=>c.room.send(c.log.rows[0].item,true)).toThrow(/Wait/)
  d.receive(c.output.shift())
  c.receive(d.output.shift())
  expect(d.log.rows.length).toBe(1)
  expect(new ReviewLog(timeline,RATE*7,first).rows[0].state).toBe('delivered')
  d.deliver({note:{...p,text:'Changed'}})
  expect(d.status.phase).toBe('closed')
  expect(d.log.rows[0].item).toEqual(p)
  c.room.close()
  d.log.clear()
  expect(second.getItem()).toBeNull()
  expect(first.getItem()).not.toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})
it('refuses unexpected, oversized, forged and unpersisted packets without issuing a receipt',()=>{
  const p=note(100,'Test')
  for(const packet of [new ArrayBuffer(2),'x'.repeat(1025),'[',JSON.stringify({saved:p.id}),
    JSON.stringify({note:p,other:1}),JSON.stringify({note:{...p,token:'never'}}),
    JSON.stringify({note:{...p,to:100}})]) {
    const a=active()
    a.receive(packet)
    expect(a.status.phase).toBe('closed')
    expect(a.log.rows).toHaveLength(0)
    expect(a.output).toEqual([])
    expect(a.channel.close).toHaveBeenCalledTimes(1)
  }
  const blocked=active({...memory(),setItem(){throw Error('blocked')}})
  blocked.deliver({note:p})
  expect(blocked.log.rows).toHaveLength(0)
  expect(blocked.output).toEqual([])
  expect(blocked.status.message).toMatch(/storage/)
})
it('bounds local storage, coordinates, text and recovery',()=>{
  const store=memory(),log=new ReviewLog(timeline,200,store)
  for(const props of [{text:''},{text:'x'.repeat(81)},{text:'x\nhello'},{text:'\u202eabc'},{from:1.5},
    {from:-1},{from:201},{from:null},{id:'bad'},{to:null},{to:9000}])
    expect(()=>checkNote({...note(0,'hello'),...props},200)).toThrow()
  for(let i=0;i<maxNotes;++i) log.add(note(i,'x'.repeat(80)),true)
  expect(()=>log.add(note(5,'extra'),true)).toThrow(/full/)
  expect(new ReviewLog(timeline,200,store).rows.length).toBe(maxNotes)
  store.setItem('','[123]')
  expect(()=>new ReviewLog(timeline,200,store)).toThrow()
  expect(store.getItem()).toBe('[123]')
})

it('makes a shared cue optional, temporary and separate from the saved review',()=>{
  const store=memory(),a=active(),b=active(store)
  a.room.share(14001)
  expect(a.output).toEqual(['{"cue":14001}'])
  b.receive(a.output.shift())
  expect(b.status.cue).toBe(14001)
  expect(store.getItem()).toBeNull()
  expect(b.output).toEqual([])
  expect(()=>a.room.share(-12)).toThrow(/position/)
  b.deliver({cue:8*RATE})
  expect(b.status.phase).toBe('closed')
  expect(b.status.cue).toBeUndefined()
  a.room.close()
})

it('does not acknowledge, retry, insert, overwrite or erase a stale snapshot',async()=>{
  const session=doc(),store=memory(),timeline=await timelineId(session)
  const first=new ReviewLog(timeline,7*RATE,store)
  const item=note(10,'Retain the restored copy')
  first.add(item,true)
  const second=new ReviewLog(timeline,7*RATE,store)
  second.add(note(11,'Newer'),true)
  const newer=store.getItem()
  expect(()=>first.add(note(12,'Stale write'),false)).toThrow(/changed/)
  expect(()=>first.clear()).toThrow(/changed/)
  await expect(reviewed(session,first,new Set([item.id]))).rejects.toThrow(/changed/)
  expect(store.getItem()).toBe(newer)
  const incoming=active(store)
  second.clear()
  incoming.deliver({note:item})
  expect(incoming.status.phase).toBe('closed')
  expect(incoming.output).toEqual([])
  expect(store.getItem()).toBeNull()
  const outgoing=active(store)
  outgoing.room.send(item)
  outgoing.output.shift()
  store.removeItem()
  outgoing.deliver({saved:item.id})
  expect(outgoing.status.phase).toBe('closed')
  expect(store.getItem()).toBeNull()
  const logged=active(store)
  logged.log.add(item,false)
  store.removeItem()
  expect(()=>logged.room.send(item,true)).toThrow(/deleted/)
  expect(logged.output).toEqual([])
  logged.room.close()
})

it('allows retry of an existing pending note at capacity without taking a new slot',()=>{
  const store=memory(),a=active(store)
  const item=note(10,'Unconfirmed')
  a.log.add(item,false)
  for(let i=1;i<maxNotes;i++) a.log.add(note(i,'Existing'),true)
  a.room.close()
  const b=active(store)
  b.room.send(b.log.rows[0].item,true)
  b.deliver({saved:item.id})
  expect(b.log.rows[0].state).toBe('delivered')
  expect(b.log.rows).toHaveLength(maxNotes)
  b.room.close()
})

it('expires invitations and interrupted receipts on wake before queued timeouts run',()=>{
  vi.useFakeTimers()
  const a=endpoint()
  vi.setSystemTime(Date.now()+180000)
  a.room.confirm()
  expect(a.output).toEqual([])
  expect(a.status.message).toMatch(/expired/)
  const b=active()
  const item=note(10,'Unconfirmed')
  b.room.send(item)
  vi.setSystemTime(Date.now()+20000)
  b.deliver({saved:item.id})
  expect(b.log.rows[0].state).toBe('pending')
  expect(b.status.message).toMatch(/Reconnect/)
  expect(vi.getTimerCount()).toBe(0)
})

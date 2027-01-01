import { expect,it,vi } from 'vitest'
import { addTake,blank } from '../session'
import { groups } from '../groups'
import { note,ReviewLog,timelineId } from './review'
import { ReviewChannel,type RoomStatus } from './reviewChannel'
import { acceptMix,applyMix,changeMix,checkChanges,conflict,mixTopology,routingId,readMix,stripNames,type Change } from './reviewMix'

function session() {
  const doc=addTake(addTake(blank(),'hidden','My guitar',0,128),'also private','My drums',128,128)
  doc.notes='Work in progress'
  doc.tracks[1].automation=[{frame:0,gain:.75}]
  doc.buses=groups(doc)
  doc.buses[1].name='Local name'
  doc.buses[1].output=3
  doc.tracks[0].bus=1
  return doc
}
const proposal:Change[]=[[0,'volume',1,.5],[1,'mute',0,1],[33,'pan',0,-.2],[36,'mono',0,1]]

it('keeps track IDs, clip data, envelopes and group names local when applying selected controls',async()=>{
  const doc=session(),timeline=await timelineId(doc),routing=await routingId(mixTopology(doc))
  const before=structuredClone(doc)
  const next=await acceptMix(doc,timeline,routing,proposal,proposal.slice(1))
  expect(doc).toEqual(before)
  expect(next.tracks[0]).toBe(doc.tracks[0])
  expect(next.tracks[1]).toEqual({...doc.tracks[1],muted:true})
  expect(next.buses?.[1]).toEqual({...doc.buses![1],pan:-.2})
  expect(next.masterMono).toBe(true)
  expect(next.notes).toBe('Work in progress')
  expect(await timelineId(next)).toBe(timeline)
  expect(stripNames(doc).get(35)).toContain('Group 4')
  expect(stripNames(doc).get(32)).toBeUndefined()
  expect(JSON.stringify(proposal)).not.toMatch(/Local|Work|guitar|private|hidden/)
})
it('requires the same timeline, selected offer and unchanged baselines',async()=>{
  const doc=session(),timeline=await timelineId(doc),routing=await routingId(mixTopology(doc))
  const swapped={...doc,tracks:doc.tracks.slice().reverse()}
  await expect(acceptMix(swapped,timeline,routing,proposal,proposal)).rejects.toThrow(/timeline/)
  await expect(acceptMix(doc,timeline,routing,proposal,[[1,'solo',0,1]])).rejects.toThrow(/current/)
  doc.tracks[0].volume=.75
  expect(conflict(doc,proposal[0])).toBe(true)
  await expect(acceptMix(doc,timeline,routing,proposal,proposal)).rejects.toThrow(/values changed/)
  const next=await acceptMix(doc,timeline,routing,proposal,proposal.slice(1))
  expect(next.tracks[0].volume).toBe(.75)
  expect(next.masterMono).toBe(true)
  expect(()=>applyMix(doc,[[32,'mute',0,1]])).toThrow(/values changed/)
  expect(()=>applyMix(doc,[[3,'volume',1,.3]])).toThrow(/values changed/)
})
it('refuses a solo proposal after another strip gains Solo Safe and retains legacy routes when off',async()=>{
  const doc=session(),timeline=await timelineId(doc)
  const before=mixTopology(doc),routing=await routingId(before)
  expect(before).toBe(JSON.stringify([doc.id,doc.tracks.map(t=>[t.id,t.bus,false,false,[]]),doc.buses!.map(b=>b.output)]))
  const solo:Change[]=[[0,'solo',0,1]]
  doc.tracks[1].soloSafe=true
  await expect(acceptMix(doc,timeline,routing,solo,solo)).rejects.toThrow(/routing changed/)
  expect(doc.tracks[0].soloed).toBe(false)
  const current=await acceptMix(doc,timeline,await routingId(mixTopology(doc)),solo,solo)
  expect(current.tracks[0].soloed).toBe(true)
  expect(current.tracks[1].soloSafe).toBe(true)
  delete doc.tracks[1].soloSafe
  expect(mixTopology(doc)).toBe(before)
})

it('edits one draft value per strip control and resets by matching its starting value',()=>{
  const doc=session()
  let edits=changeMix(doc,[],1,'pan',.37)
  edits=changeMix(doc,edits,1,'pan',-.7)
  expect(edits).toEqual([[1,'pan',0,-.7]])
  expect(changeMix(doc,edits,1,'pan',0)).toEqual([])
  const options:Change[]=[[1,'solo',0,1],[35,'mute',0,1],[35,'solo',0,1],[33,'volume',1,.25],
    [36,'mute',0,1],[36,'volume',1,.5],[0,'pan',0,1],[1,'volume',1,0]]
  const mix=applyMix(doc,options)
  for(const [i,c,,n] of options) expect(readMix(mix,i,c)).toBe(n)
  expect(()=>changeMix(doc,options,0,'volume',0)).toThrow(/eight/)
})
it('accepts only bounded, distinct and meaningful control updates',()=>{
  for(const rows of [[],null,{},proposal.concat(proposal),proposal.concat(proposal,proposal),
    ...[[1,'mute',0,.5],[0,'volume',1,1],[0,'pan',-1,2],[33,'mono',0,1],[36,'pan',0,1],
      [99,'volume',0,1],[-1,'mute',0,1],[1,'__proto__',0,1],[1.1,'solo',0,1],[0,'volume',0,.1234],
      [0,'volume',0,Infinity],[0,'volume',NaN,1],[1,'mute',false,true],[0,'pan',0,1,'extra']].map(row=>[row])])
    expect(()=>checkChanges(rows)).toThrow(/Invalid/)
})

function endpoint(rounds=false,routing='b'.repeat(64),supported=true) {
  let value:string|null=null
  const store={getItem:()=>value,setItem:vi.fn((_:string,input:string)=>{value=input}),removeItem:vi.fn(()=>{value=null})}
  const log=new ReviewLog('a'.repeat(64),500,store)
  const wire:string[]=[]
  let state:RoomStatus|undefined
  const channel={readyState:'open',bufferedAmount:0,close:vi.fn(),send:(s:string)=>wire.push(s)} as unknown as RTCDataChannel
  const room=new ReviewChannel(channel,log,s=>{state=s},rounds,routing)
  const receive=(data:string)=>channel.onmessage?.call(channel,{data} as MessageEvent)
  const take=()=>wire.shift()!
  room.setMixerSupport(supported)
  channel.onopen?.call(channel,new Event('open'))
  room.confirm()
  receive(take())
  receive(take())
  return {room,store,wire,take,receive,get state(){return state!}}
}

it('exchanges only a random request ID until permission and explicit send, with no review storage',()=>{
  const a=endpoint(),b=endpoint()
  a.room.requestMix()
  const id=a.state.outgoing!.id
  expect(a.wire.map(s=>JSON.parse(s))).toEqual([{mixRequest:id}])
  expect(()=>a.room.sendMix(id,proposal)).toThrow()
  b.receive(a.take())
  expect(b.wire).toEqual([])
  expect(b.room.currentMix()).toBeUndefined()
  b.room.allowMix(id)
  expect(b.wire.map(s=>JSON.parse(s))).toEqual([{mixAllow:id}])
  a.receive(b.take())
  expect(a.wire).toEqual([])
  a.room.sendMix(id,proposal)
  const payload=a.take()
  expect(JSON.parse(payload)).toEqual({mix:{id,changes:proposal,routing:'b'.repeat(64)}})
  expect(payload.length).toBeLessThan(1024)
  b.receive(payload)
  expect(b.room.currentMix()).toEqual(proposal)
  expect(b.wire).toEqual([])
  expect(()=>a.room.sendMix(id,proposal)).toThrow()
  expect(()=>a.room.withdrawMix(id)).toThrow()
  b.room.declineMix(id)
  expect(b.room.currentMix()).toBeUndefined()
  a.receive(b.take())
  expect(a.state.outgoing).toBeUndefined()
  for(const p of [a,b]) {
    expect(p.store.setItem).not.toHaveBeenCalled()
    p.room.close()
  }
})
it('drops approvals and proposals crossing a withdrawal or decline with simultaneous opposite requests',()=>{
  const a=endpoint(),b=endpoint()
  a.room.requestMix()
  b.room.requestMix()
  const x=a.state.outgoing!.id,y=b.state.outgoing!.id
  a.receive(b.take())
  b.receive(a.take())
  b.room.allowMix(x)
  a.room.withdrawMix(x)
  a.receive(b.take())
  b.receive(a.take())
  expect(a.state.outgoing).toBeUndefined()
  expect(b.state.incoming).toBeUndefined()
  a.room.allowMix(y)
  b.receive(a.take())
  a.room.declineMix(y)
  b.room.sendMix(y,proposal)
  a.receive(b.take())
  b.receive(a.take())
  for(const peer of [a,b]) {
    expect(peer.state.phase).toBe('live')
    expect(peer.room.currentMix()).toBeUndefined()
    peer.room.close()
  }
})
it('rejects unsolicited, malformed, oversized and replayed proposals and limits fresh requests',()=>{
  const id=note(0,'id').id
  for(const packet of [{mixAllow:id},{mix:{id,changes:proposal}},{mixWithdraw:id},{mixDecline:id}]) {
    const e=endpoint()
    e.receive(JSON.stringify(packet))
    expect(e.state.phase).toBe('closed')
  }
  for(const mix of [{id,changes:[]},{id,changes:proposal,name:'private'},
    {id:note(0,'bad').id,changes:proposal},{id,changes:'x'.repeat(1024)}]) {
    const e=endpoint()
    e.receive(JSON.stringify({mixRequest:id}))
    e.room.allowMix(id)
    e.receive(JSON.stringify({mix}))
    expect(e.state.phase).toBe('closed')
    expect(e.room.currentMix()).toBeUndefined()
  }
  const a=endpoint(),b=endpoint()
  for(let i=0;i<8;i++) {
    a.room.requestMix()
    b.receive(a.take())
    b.room.declineMix(a.state.outgoing!.id)
    a.receive(b.take())
  }
  expect(()=>a.room.requestMix()).toThrow(/eight/)
  b.receive(JSON.stringify({mixRequest:id}))
  expect(b.state.phase).toBe('closed')
  a.receive(JSON.stringify({mixRequest:id}))
  a.room.declineMix(id)
  a.receive(JSON.stringify({mixRequest:id}))
  expect(a.state.phase).toBe('closed')
})

it('retires a proposed batch without exposing selected controls and requires fresh consent',()=>{
  const a=endpoint(true),b=endpoint(true)
  a.room.requestMix()
  const id=a.state.outgoing!.id
  b.receive(a.take())
  b.room.allowMix(id)
  a.receive(b.take())
  a.room.sendMix(id,proposal)
  b.receive(a.take())
  expect(()=>b.room.finishRound(proposal)).toThrow()
  const received=b.room.currentMix()!
  b.room.finishRound(received)
  const receipt=b.take()
  expect(JSON.parse(receipt)).toEqual({mixReviewed:id})
  a.receive(receipt)
  expect(a.state.outgoing).toBeUndefined()
  expect(()=>b.room.finishRound(received)).toThrow()
  a.room.requestMix()
  expect(()=>a.room.sendMix(a.state.outgoing!.id,proposal)).toThrow()
  a.receive(receipt)
  expect(a.state.phase).toBe('closed')
  b.room.close()
})

it('rejects stale routes and strip identities even if group levels and numerical slots still match',async()=>{
  const doc=session()
  doc.tracks[1].bus=1
  const timeline=await timelineId(doc),routing=await routingId(mixTopology(doc))
  const bus:Change[]=[[33,'pan',0,-.2]]
  const alternate=structuredClone(doc)
  alternate.tracks[0].name='Different label'
  alternate.tracks[0].volume=.2
  alternate.buses![1].name='Local group'
  expect(await routingId(mixTopology(alternate))).toBe(routing)
  for(const change of [
    (v:typeof doc)=>{v.tracks[0].bus=2},
    (v:typeof doc)=>{v.buses![1].output=0},
    (v:typeof doc)=>{v.tracks[0].mainOff=true},
    (v:typeof doc)=>{v.tracks[1].sends=[{bus:0,gain:.25,pre:true,muted:false}]},
  ]) {
    const other=structuredClone(doc)
    change(other)
    expect(await timelineId(other)).toBe(timeline)
    expect(readMix(other,33,'pan')).toBe(0)
    await expect(acceptMix(other,timeline,routing,bus,bus)).rejects.toThrow(/routing/)
  }
  const changed=structuredClone(doc)
  changed.tracks[0].id=crypto.randomUUID()
  expect(mixTopology(changed)).not.toBe(mixTopology(doc))
  await expect(acceptMix(changed,timeline,routing,bus,bus)).rejects.toThrow(/timeline/)
})

it('declines mismatched or missing routing fingerprints before audition, keeping notes available',()=>{
  for(const legacy of [false,true]) {
    const a=endpoint(),b=endpoint(false,'c'.repeat(64))
    a.room.requestMix()
    const id=a.state.outgoing!.id
    b.receive(a.take())
    b.room.allowMix(id)
    a.receive(b.take())
    a.room.sendMix(id,proposal)
    const message=JSON.parse(a.take())
    if(legacy) delete message.mix.routing
    b.receive(JSON.stringify(message))
    expect(b.state.phase).toBe('live')
    expect(b.state.message).toMatch(/routing/)
    expect(b.room.currentMix()).toBeUndefined()
    expect(b.state.incoming).toBeUndefined()
    a.receive(b.take())
    expect(a.state.outgoing).toBeUndefined()
    a.room.send(note(3,'Cue'))
    b.receive(a.take())
    a.receive(b.take())
    expect(a.state.phase).toBe('live')
    for(const peer of [a,b]) peer.room.close()
  }
})

it('keeps legacy peers in note-only review without sending a routing fingerprint or requesting permission',()=>{
  const peer=endpoint(false,undefined,false)
  expect(peer.room.canMix).toBe(false)
  expect(()=>peer.room.requestMix()).toThrow(/Update both/)
  expect(peer.wire).toEqual([])
  const id=note(0,'old').id
  peer.receive(JSON.stringify({mixRequest:id}))
  expect(peer.state.phase).toBe('live')
  expect(peer.state.incoming).toBeUndefined()
  expect(JSON.parse(peer.take())).toEqual({mixDecline:id})
  peer.room.share(10)
  expect(JSON.parse(peer.take())).toEqual({cue:10})
  peer.room.close()
})

it('retires consent and received changes after suspended sessions without waiting for timers',()=>{
  vi.useFakeTimers()
  try{
    const a=endpoint(true),b=endpoint(true)
    a.room.requestMix()
    const id=a.state.outgoing!.id
    b.receive(a.take())
    b.room.allowMix(id)
    a.receive(b.take())
    a.room.sendMix(id,proposal)
    b.receive(a.take())
    expect(b.room.currentMix()).toEqual(proposal)
    b.room.requestMix()
    const other=b.state.outgoing!.id
    a.receive(b.take())
    a.room.allowMix(other)
    b.receive(a.take())
    vi.setSystemTime(Date.now()+7200000)
    expect(b.room.currentMix()).toBeUndefined()
    expect(b.state.phase).toBe('closed')
    expect(()=>b.room.sendMix(other,proposal)).toThrow()
    expect(b.wire).toEqual([])
    a.receive(JSON.stringify({mix:{id:other,changes:proposal,routing:'b'.repeat(64)}}))
    expect(a.state.phase).toBe('closed')
    expect(a.room.currentMix()).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

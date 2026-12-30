import { describe,expect,it } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { addTake, blank, diskCopy, edit, PROJECT_LIMIT, type Sound } from '../session'
import type { Snapshot } from '../library'
import { importCode, newCode, seal, unseal } from '../sync/private'
import { rackDefaults } from '../process/rack'
import { accept, compose, examine, readPackage } from './transfer'

const names={from:'River',to:'Jules',note:'Add an alternate take at bar 2.'}
function project():Snapshot {
  const doc=addTake(addTake(blank(),'selected','Backing',0,4),'private','Do not share',0,3)
  const backing=doc.tracks[0]
  backing.clips[0].offset=1
  backing.clips[0].processing={dry:'original',offset:0,name:'Private rack',preset:{version:1,rack:rackDefaults}}
  backing.pan=-.5
  backing.volume=.75
  doc.cues=[{id:'private',from:0,to:48000,text:'Private cue text'}]
  doc.name='Private original'
  doc.tempo=90
  const media=new Map([
    ['selected',diskCopy([Float32Array.from([99,.25,.5,.75,1,88])])],
    ['private',diskCopy([Float32Array.from([52,53,54])])],
    ['original',diskCopy([new Float32Array(6).fill(42)])],
  ])
  return {doc,media}
}
async function setup() {
  const current=project(), code=newCode()
  const inviteFile=await compose(current,[current.doc.tracks[0].id],names,code)
  const invitation=await readPackage(inviteFile,code)
  const media=new Map(invitation.snapshot.media)
  media.set('new',[new Float32Array(3).fill(.125)])
  const take=addTake(invitation.snapshot.doc,'new','New harmony',240,3)
  const doc=edit(take,take.tracks[1].clips[0].id,'trim-start',241)
  const file=await compose({doc,media},[doc.tracks[1].id],{from:names.to,to:names.from,note:'Alternate'},code,invitation)
  const proposal=await readPackage(file,code)
  return {current,code,inviteFile,invitation,proposal,file}
}

describe('private project collaboration',()=>{
  it('shares only named tracks and clip spans with fresh IDs and no hidden media, notes or processing',async()=>{
    const {current,code,inviteFile,invitation}=await setup()
    expect(await inviteFile.slice(0,8).text()).toBe('OSPRIV01')
    expect(await inviteFile.text()).not.toContain(names.note)
    const plain=await (await unseal(inviteFile,await importCode(code))).text()
    for (const text of ['Private cue text','Do not share','Private original','Private rack',current.doc.id,current.doc.tracks[0].id])
      expect(plain).not.toContain(text)
    const {doc,media}=invitation.snapshot
    expect(doc.cues).toBeUndefined()
    expect(doc.tempo).toBe(90)
    expect(doc.tracks).toHaveLength(1)
    expect(doc.tracks[0]).toMatchObject({name:'Backing',pan:-.5,volume:.75})
    expect(media.size).toBe(1)
    const clip=doc.tracks[0].clips[0]
    expect(clip.processing).toBeUndefined()
    expect(clip.offset).toBe(0)
    expect(Array.from((media.get(clip.asset) as Sound)[0])).toEqual([.25,.5,.75,1])
    expect((await examine(invitation.snapshot,invitation)).status).toBe('reply')
  })
  it('accepts a selected aligned take exactly once while retaining all originals and dry media',async()=>{
    const {current,proposal}=await setup()
    expect((await examine(current,proposal)).status).toBe('match')
    const before=await unpack(await archiveAsync(current.doc,current.media))
    expect((await examine(before,proposal)).status).toBe('match')
    const ids=proposal.snapshot.doc.tracks.map(t=>t.id)
    const merged=await accept(current,proposal,ids,PROJECT_LIMIT)
    expect(current.doc.tracks).toHaveLength(2)
    expect(merged.doc.tracks.slice(0,2)).toEqual(current.doc.tracks)
    expect(merged.media.get('original')).toBe(current.media.get('original'))
    expect(merged.doc.tracks[2]).toMatchObject({name:'New harmony',muted:false,clips:[{start:241,offset:0,length:2}]})
    expect((await examine(merged,proposal)).duplicates).toEqual(ids)
    await expect(accept(merged,proposal,ids,PROJECT_LIMIT)).rejects.toThrow(/Already/)
    await expect(accept(current,proposal,ids,2)).rejects.toThrow(/space/)
  })
  it('detects changes in the private mix and in source bytes even when names and positions match',async()=>{
    const {current,proposal}=await setup()
    const changed=new Map(current.media)
    changed.set('private',[new Float32Array(3).fill(.123)])
    for (const state of [{...current,media:changed},{...current,doc:{...current.doc,master:.6}}]) {
      expect((await examine(state,proposal)).status).toBe('conflict')
      const next=await accept(state,proposal,[proposal.snapshot.doc.tracks[0].id],PROJECT_LIMIT)
      expect(next.doc.tracks[2]).toMatchObject({name:'Alternate · New harmony',muted:true})
      expect(next.doc.tracks[0]).toBe(state.doc.tracks[0])
    }
  })
  it('refuses a foreign session, mismatched code, damaged bytes, partial selection and unexpected fields',async()=>{
    const {current,invitation,proposal,file,code}=await setup()
    await expect(examine(project(),proposal)).rejects.toThrow(/that sent/)
    await expect(readPackage(file,newCode())).rejects.toThrow(/recovery code/)
    await expect(readPackage(file.slice(0,-1),code)).rejects.toThrow()
    await expect(compose(current,[],names,code)).rejects.toThrow(/Choose/)
    await expect(compose(current,[current.doc.tracks[0].id],names,code,invitation)).rejects.toThrow(/editable copy/)
    const key=await importCode(code), data=await unseal(file,key)
    const n=new DataView(await data.slice(8,12).arrayBuffer()).getUint32(0)
    const info=JSON.parse(await data.slice(12,12+n).text())
    const payload=JSON.stringify({...info,runAfterImport:'forbidden'})
    const size=new Uint8Array(4)
    new DataView(size.buffer).setUint32(0,payload.length)
    const bad=await seal(new Blob([data.slice(0,8),size,payload,data.slice(12+n)]),key)
    await expect(readPackage(bad,code)).rejects.toThrow(/Invalid/)
  })
})

describe('optional session grid and cue exchange',()=>{
  function mapped() {
    const current=project()
    Object.assign(current.doc,{
      notes:'Private lyrics',
      metronome:{numerator:3,denominator:8,accents:[true,false,true],volume:.67,regular:{pcm:'QUJDREVGR0hJSktMTU5PUA=='},accent:''},
      meterMarkers:[{id:'private_meter',frame:24000,numerator:2,denominator:4,accents:[true,false]}],
      tempoMarkers:[{id:'private_tempo',frame:48000,tempo:110}],
      markers:[{id:'first',name:'Start',from:0,to:24000,color:'#abcdef'},
        {id:'last',name:'Private instruction',from:48000,color:'#223344'}],
    })
    return current
  }
  it('defaults to the old envelope, shares only chosen cues and rebuilds a safe grid with fresh IDs',async()=>{
    const current=mapped(), code=newCode(), ids=[current.doc.tracks[0].id]
    const plain=await readPackage(await compose(current,ids,names,code),code)
    expect(plain.info.format).toBe('OpenStudio exchange 1')
    expect(plain.snapshot.doc.markers).toBeUndefined()
    expect(plain.snapshot.doc.metronome).toBeUndefined()
    const file=await compose(current,ids,names,code,undefined,undefined,{timing:true,markers:['first']})
    const invite=await readPackage(file,code)
    expect(invite.info.format).toBe('OpenStudio exchange 2')
    const doc=invite.snapshot.doc
    expect(doc.markers).toHaveLength(1)
    expect(doc.markers![0].id).not.toBe('first')
    expect(doc).toMatchObject({markers:[{name:'Start',from:0,to:24000}],tempoMarkers:[{tempo:110,frame:48000}],
      metronome:{volume:.5,regular:'',accent:'',numerator:3,denominator:8,accents:[true,false,true]},
      meterMarkers:[{frame:24000,numerator:2,denominator:4,accents:[true,false]}]})
    const text=await (await unseal(file,await importCode(code))).text()
    for(const s of ['Private lyrics','Private instruction','private_tempo','private_meter','QUJDREVGR0hJSktMTU5PUA=='])
      expect(text).not.toContain(s)
    await expect(compose(current,ids,names,code,undefined,undefined,{markers:['missing']})).rejects.toThrow(/available markers/)
  })

  it('detects a changed reply grid and imports only approved markers without overriding the sender grid',async()=>{
    const current=mapped(), code=newCode(), ids=[current.doc.tracks[0].id]
    const invitation=await readPackage(await compose(current,ids,names,code,undefined,undefined,{timing:true}),code)
    const take=invitation.snapshot
    take.doc.markers=[{id:'new',name:'Bridge',from:12,color:'#223344'}]
    async function reply() {
      return readPackage(await compose(take,[take.doc.tracks[0].id],names,code,invitation,undefined,
        {timing:true,markers:['new']}),code)
    }
    const notes=await readPackage(await compose(take,[],names,code,invitation,undefined,{markers:['new']}),code)
    expect(notes.snapshot.doc.tracks).toEqual([])
    expect(notes.snapshot.media.size).toBe(0)
    expect(notes.snapshot.doc.markers?.[0].name).toBe('Bridge')
    await expect(compose(take,[],names,code,invitation)).rejects.toThrow(/available tracks/)
    expect((await examine(current,await reply())).status).toBe('match')
    take.doc.tempoMarkers![0].tempo=135
    const incoming=await reply()
    expect((await examine(current,incoming)).status).toBe('conflict')
    const cues=[incoming.snapshot.doc.markers![0].id]
    const only=await accept(current,incoming,[],PROJECT_LIMIT,undefined,cues)
    expect(only.doc.tracks).toEqual(current.doc.tracks)
    expect(only.doc.markers?.map(m=>m.name)).toEqual(['Start','Bridge','Private instruction'])
    await expect(accept(only,incoming,[],PROJECT_LIMIT,undefined,cues)).rejects.toThrow(/already present/)
    const merged=await accept(current,incoming,[incoming.snapshot.doc.tracks[0].id],PROJECT_LIMIT)
    expect(merged.doc.markers).toEqual(current.doc.markers)
    expect(merged.doc.tempoMarkers![0].tempo).toBe(110)
    expect(merged.doc.tracks[2].muted).toBe(true)
  })
})

describe('opt-in playable instrument exchange',()=>{
  function fixture():Snapshot {
    const doc=addTake(blank(),'print','Keys',0,96000)
    const clip=doc.tracks[0].clips[0]
    clip.pattern={version:1,bars:1,tempo:120,voice:'keys',
      notes:[{pitch:60,step:1,length:2,velocity:95,mpe:[{at:0,bend:105,pressure:82,slide:33}]}],
      controls:[{step:0,lane:'expression',value:75}]}
    return {doc,media:new Map([['print',diskCopy([new Float32Array(96000)])]])}
  }

  it('requires consent independently per track and in each direction, with or without the grid',async()=>{
    const owner=fixture(), code=newCode()
    const [track]=owner.doc.tracks,ids=[track.id]
    const normal=await readPackage(await compose(owner,ids,names,code),code)
    expect(normal.info.format).toBe('OpenStudio exchange 1')
    expect(normal.snapshot.doc.tracks[0].clips[0].pattern).toBeUndefined()
    const original=await readPackage(await compose(owner,ids,names,code,undefined,undefined,{patternTracks:ids}),code)
    expect(original.info.format).toBe('OpenStudio exchange 3')
    const copy=original.snapshot,peer=[copy.doc.tracks[0].id]
    expect(copy.doc.tracks[0].clips[0].pattern).toEqual(track.clips[0].pattern)
    const privateReply=await readPackage(await compose(copy,peer,names,code,original),code)
    expect(privateReply.snapshot.doc.tracks[0].clips[0].pattern).toBeUndefined()
    const reply=await readPackage(await compose(copy,peer,names,code,original,undefined,
      {timing:true,patternTracks:peer}),code)
    const saved=await accept(owner,reply,[reply.snapshot.doc.tracks[0].id],PROJECT_LIMIT)
    expect(saved.doc.tracks[1].clips[0].pattern).toEqual(track.clips[0].pattern)
  })

  it('never sends notes outside a split or trimmed source and refuses unrelated or stale selections',async()=>{
    const current=fixture(),code=newCode()
    const [track]=current.doc.tracks,ids=[track.id]
    const clip=track.clips[0]
    const send=(patternTracks=ids)=>compose(current,ids,names,code,undefined,undefined,{patternTracks})
    await expect(send(['missing'])).rejects.toThrow()
    await expect(send([...ids,...ids])).rejects.toThrow()
    clip.length=48000
    await expect(send()).rejects.toThrow(/complete instrument pattern/)
    track.clips.push({...clip,id:'complete',start:48000,length:96000})
    const [short,complete]=(await readPackage(await send(),code)).snapshot.doc.tracks[0].clips
    expect(short.pattern).toBeUndefined()
    expect(complete.pattern).toEqual(clip.pattern)
  })
})

it('keeps private remix permissions tied to the original invitation without forwarding project notes',async()=>{
  const original=project()
  original.doc.notes='Original notes stay local'
  const ids=[original.doc.tracks[0].id]
  const code=newCode()
  const remix={scope:'private-return' as const,title:'Source',credit:'River and Jules'}
  const create=(credit:string)=>compose(original,ids,names,code,undefined,undefined,{remix:{...remix,credit}})
  await expect(create('')).rejects.toThrow(/credit/)
  await expect(create('Forged\ncredit')).rejects.toThrow(/credit/)
  const invite=await readPackage(await create(remix.credit),code)
  expect(invite.info.format).toBe('OpenStudio exchange 4')
  expect(invite.snapshot.doc.notes).toContain(remix.credit)
  expect(invite.snapshot.doc.notes).not.toContain('Original notes')
  const copy=await unpack(await archiveAsync(invite.snapshot.doc,invite.snapshot.media))
  expect(copy.doc.notes).toContain(invite.info.base)
  copy.doc.notes='Personal draft'
  const shared=[copy.doc.tracks[0].id]
  const reply={from:names.to,to:names.from,note:'Thanks'}
  await expect(compose(copy,shared,names,code,invite)).rejects.toThrow(/invited names/)
  await expect(compose(copy,shared,reply,code,invite,undefined,{remix})).rejects.toThrow(/cannot change/)
  const proposal=await readPackage(await compose(copy,shared,reply,code,invite),code)
  expect(proposal.snapshot.doc.notes).toEqual(invite.snapshot.doc.notes)
  const result=await accept(original,proposal,[proposal.snapshot.doc.tracks[0].id],PROJECT_LIMIT)
  expect(result.doc.notes).toBe(original.doc.notes+'\n\n'+invite.snapshot.doc.notes)
  expect(original.doc.notes).toBe('Original notes stay local')
  const legacy=await readPackage(await compose(original,ids,names,code),code)
  expect(legacy.snapshot.doc.notes).toBeUndefined()
  expect(legacy.info.remix).toBeUndefined()
})

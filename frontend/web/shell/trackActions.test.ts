import { describe,expect,it } from 'vitest'
import { archiveAsync, desktopArrangement, desktopOverdub, desktopReturn, openSession, unpack } from '../archive'
import { groups } from '../groups'
import { emptyBank } from '../instruments/padSchema'
import type { Snapshot } from '../library'
import { rackDefaults } from '../process/rack'
import { addTake, blank, edit, uid, validate, type Media } from '../session'
import { protectLocked } from './clipPolicy'
import { reviewTake } from './cues'
import { editTime } from './timeSelection'
import { changeTrack, manageTracks } from './trackActions'

function empty():Snapshot {return {doc:blank(true),media:new Map()}}
function fixture() {
  const media:Media=new Map([
    ['A',[new Float32Array(256).fill(.2)]],
    ['B',[new Float32Array(256).fill(-.2)]],
    ['dry',[new Float32Array(256)]],
  ])
  const doc=addTake(addTake(addTake(blank(),'A','One',0,256),'B','Two',0,256),'A','Three',0,256)
  doc.buses=groups(doc)
  const [a,b,c]=doc.tracks
  a.takeGroup=c.takeGroup='takes'
  a.clips[0].groupId=c.clips[0].groupId='linked'
  a.clips[0].processing={dry:'dry',offset:0,name:'Raw',preset:{version:1,rack:rackDefaults}}
  a.recordSafe=true
  a.bus=1
  a.sends=[{bus:0,gain:.6,muted:false,pre:true}]
  a.sendLines=[{bus:0,automation:[{frame:0,gain:.7}]}]
  a.panLine=[{frame:20,gain:.4}]
  c.muted=true
  validate(doc,media)
  return {state:{doc,media},a,b,c}
}

describe('atomic track selection commands',()=>{
  it('creates empty channels in order and keeps a silent project editable across ZIP restore and duplication',async()=>{
    const origin=empty()
    const {next,tracks}=manageTracks(origin,[],{create:3,name:'  Chorus  '})
    expect(next.doc.tracks.map(t=>t.name)).toEqual(['Chorus 1','Chorus 2','Chorus 3'])
    expect(tracks).toEqual(next.doc.tracks.map(t=>t.id))
    expect(new Set(tracks).size).toBe(3)
    expect(next.media).toBe(origin.media)
    expect(origin.doc.tracks).toHaveLength(0)
    const safe=manageTracks(next,[tracks[1]],'safe').next
    const restored=await unpack(await archiveAsync(safe.doc,safe.media))
    expect(restored).toEqual(safe)
    const copied=changeTrack(restored,restored.doc.tracks[1],false)
    expect(copied.selection).toEqual([])
    expect(copied.next.doc.tracks[2]).toMatchObject({name:'Chorus 2 copy',recordSafe:true,clips:[]})
    const removed=manageTracks(copied.next,copied.next.doc.tracks.map(t=>t.id),'remove')
    expect(removed.tracks).toEqual([])
    expect(removed.next).toEqual(origin)
    expect(await unpack(await archiveAsync(removed.next.doc,removed.next.media))).toEqual(origin)
    expect(manageTracks(origin,[],{create:1,name:'  '}).next.doc.tracks[0].name).toBe('Audio')
  })

  it('checks capacities, stale or repeated choices and invalid labels before changing a row',()=>{
    for(const create of [-1,0,1.5,NaN,Infinity,33])
      expect(()=>manageTracks(empty(),[],{create,name:'X'})).toThrow(/limit/)
    for(const name of ['A\nB','A\0B','x'.repeat(100),'x'.repeat(101)])
      expect(()=>manageTracks(empty(),[],{create:2,name})).toThrow(/name/)
    expect(manageTracks(empty(),[],{create:1,name:'x'.repeat(100)}).next.doc.tracks[0].name).toHaveLength(100)
    const {next,tracks}=manageTracks(empty(),[],{create:32,name:'x'.repeat(97)})
    expect(next.doc.tracks[31].name).toBe('x'.repeat(97)+' 32')
    expect(()=>manageTracks(next,tracks,'duplicate')).toThrow(/limit/)
    expect(()=>manageTracks(next,[],{create:1,name:'Another'})).toThrow(/limit/)
    for(const ids of [[],[tracks[0],tracks[0]],[tracks[1],'missing']])
      expect(()=>manageTracks(next,ids,'remove')).toThrow(/selection/)
    expect(next.doc.tracks).toHaveLength(32)
    const {state,a}=fixture()
    delete a.clips[0].processing
    a.clips=Array.from({length:256},(_,i)=>({...a.clips[0],start:i,length:1,id:uid()}))
    expect(()=>manageTracks(state,[a.id],'duplicate')).toThrow(/512/)
    expect(state.doc.tracks).toHaveLength(3)
  })

  it('updates only selected flags, retains clip references, and returns the same snapshot on a repeated action',()=>{
    const {state,a,b,c}=fixture()
    a.clips[0].locked=true
    let current=state
    for(const [action,flag,value] of [['mute','muted',true],['unmute','muted',false],['solo','soloed',true],
      ['unsolo','soloed',false],['safe','recordSafe',true],['unsafe','recordSafe',undefined]] as const) {
      const {next,tracks}=manageTracks(current,[c.id,a.id],action)
      expect(tracks).toEqual([a.id,c.id])
      expect(next.doc.tracks[1]).toBe(b)
      expect(next.doc.tracks[0].clips).toBe(a.clips)
      for(const i of [0,2]) expect(next.doc.tracks[i][flag]).toBe(value)
      protectLocked(state.doc,next.doc)
      expect(manageTracks(next,tracks,action).next).toBe(next)
      current=next
    }
    expect(a.recordSafe).toBe(true)
    expect(c.muted).toBe(true)
  })

  it('toggles each channel independently and restores mixed states without touching other controls',()=>{
    const {state,a,b,c}=fixture()
    a.clips[0].locked=true
    a.soloed=true
    const ids=[c.id,a.id]
    a.soloSafe=true
    const safe=manageTracks(state,ids,'toggleSoloSafe').next
    expect(safe.doc.tracks.map(track=>track.soloSafe)).toEqual([undefined,undefined,true])
    expect(safe.doc.tracks[1]).toBe(b)
    protectLocked(state.doc,safe.doc)
    expect(manageTracks(safe,ids,'toggleSoloSafe').next).toEqual(state)
    const both=manageTracks(manageTracks(state,ids,'toggleSolo').next,ids,'toggleMute').next
    expect(both.doc.tracks[0]).toMatchObject({muted:true,soloed:false,recordSafe:true})
    expect(both.doc.tracks[1]).toBe(b)
    expect(both.doc.tracks[2]).toMatchObject({muted:false,soloed:true})
    protectLocked(state.doc,both.doc)
    expect(manageTracks(manageTracks(both,ids,'toggleMute').next,ids,'toggleSolo').next).toEqual(state)
  })

  it('reorders nonadjacent locked and empty channels in project order without changing their routing or media',async()=>{
    const {state,a,b,c}=fixture()
    a.clips[0].locked=true
    const {next:base}=manageTracks(state,[],{create:2,name:'Room'})
    const [,,,d,e]=base.doc.tracks
    const original=structuredClone(base.doc)
    for(const move of ['before','after'] as const){
      const action={move,destination:b.id}
      const {next,tracks}=manageTracks(base,[e.id,c.id,a.id],action)
      expect(tracks).toEqual([a.id,c.id,e.id])
      const expected=move==='before'?[a,c,e,b,d]:[b,a,c,e,d]
      expected.forEach((t,i)=>expect(next.doc.tracks[i]).toBe(t))
      expect(next.media).toBe(base.media)
      expect(manageTracks(next,tracks,action).next).toBe(next)
      protectLocked(base.doc,next.doc)
      expect(await unpack(await archiveAsync(next.doc,next.media))).toEqual(next)
    }
    expect(base.doc).toEqual(original)
    for(const destination of ['missing',a.id,c.id])
      expect(()=>manageTracks(base,[a.id,c.id],{move:'after',destination})).toThrow(/destination/)
    for(const ids of [[],['missing'],[a.id,a.id]])
      expect(()=>manageTracks(base,ids,{move:'before',destination:b.id})).toThrow(/selection/)
  })

  it('keeps the desktop reference first and refuses either end of a move involving its protected row',async()=>{
    const project=new Blob([JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tracks:[{id:'x',clips:[]}]})])
    const original=await desktopOverdub(project,[new Float32Array(256)])
    const print=original.doc.desktop!.trackId
    const {next,tracks:[a,b,c]}=manageTracks(original,[],{create:3,name:'Dub'})
    for(const move of ['before','after'] as const){
      expect(()=>manageTracks(next,[a],{move,destination:print})).toThrow(/destination/)
      expect(()=>manageTracks(next,[a,print],{move,destination:b})).toThrow(/editable/)
    }
    const moved=manageTracks(next,[c,b],{move:'before',destination:a})
    expect(moved.next.doc.tracks.map(t=>t.id)).toEqual([print,b,c,a])
    expect(moved.next.doc.tracks[0]).toBe(original.doc.tracks[0])
    expect(moved.next.doc.desktop).toBe(original.doc.desktop)
  })

  it('duplicates grouped takes next to their sources, retaining locks, mixer, routing and shared dry media',async()=>{
    const {state,a,b,c}=fixture()
    a.clips[0].locked=true
    const original=structuredClone(state.doc)
    const {next,tracks}=manageTracks(state,[c.id,a.id],'duplicate')
    const [a0,x,b0,c0,y]=next.doc.tracks
    expect([a0,b0,c0]).toEqual([a,b,c])
    expect(tracks).toEqual([x.id,y.id])
    expect(new Set([...next.doc.tracks.map(t=>t.id),...next.doc.tracks.map(t=>t.clips[0].id)]).size).toBe(10)
    expect(x.takeGroup).toBeTruthy()
    expect(x.takeGroup).toBe(y.takeGroup)
    expect(x.takeGroup).not.toBe(a.takeGroup)
    expect(x.clips[0].groupId).toBeTruthy()
    expect(x.clips[0].groupId).toBe(y.clips[0].groupId)
    expect(x.clips[0].groupId).not.toBe(a.clips[0].groupId)
    expect(x.clips[0]).toMatchObject({asset:'A',locked:true,processing:{dry:'dry'}})
    expect(x).toMatchObject({recordSafe:true,bus:1,sends:a.sends,sendLines:a.sendLines,panLine:a.panLine})
    expect(next.media).toBe(state.media)
    expect(state.doc).toEqual(original)
    protectLocked(state.doc,next.doc)
    expect(await unpack(await archiveAsync(next.doc,next.media))).toEqual(next)
    const single=changeTrack(state,c,false)
    expect(single.next.doc.tracks.at(-1)!.takeGroup).toBeUndefined()
    expect(single.next.doc.tracks.at(-1)!.clips[0].groupId).toBeUndefined()
    expect(single.selection).toEqual([single.next.doc.tracks.at(-1)!.clips[0].id])
  })

  it('prevents partial linked deletion and protects pads, approved takes, alternates and locked clips',()=>{
    const {state,a,b,c}=fixture()
    expect(()=>changeTrack(state,a,true)).toThrow(/linked/)
    a.clips[0].locked=true
    expect(()=>manageTracks(state,[a.id,c.id],'remove')).toThrow(/Unlock/)
    delete a.clips[0].locked
    state.doc.pads=emptyBank()
    state.doc.pads[1]={id:a.clips[0].id,shift:0,gain:1,loop:false}
    expect(()=>manageTracks(state,[a.id,c.id],'remove')).toThrow(/sample pads/)
    delete state.doc.pads
    const line={id:'line',text:'Test',from:0,to:256}
    state.doc.cues=[{...line,take:reviewTake(line,b.clips[0]),alternates:[reviewTake(line,c.clips[0])]}]
    expect(()=>changeTrack(state,b,true)).toThrow(/approvals/)
    expect(()=>manageTracks(state,[a.id,c.id],'remove')).toThrow(/approvals/)
    expect(state.media.size).toBe(3)
    expect(state.doc.tracks).toHaveLength(3)
  })

  it('drops only unused PCM, including originals, and retires only singleton take groups affected by removal',()=>{
    const {state,a,b,c}=fixture()
    delete a.clips[0].groupId
    delete c.clips[0].groupId
    const revised=manageTracks(state,[c.id],'remove').next
    expect(revised.doc.tracks[0].takeGroup).toBeUndefined()
    expect(revised.media.get('A')).toBe(state.media.get('A'))
    expect(revised.media.get('dry')).toBe(state.media.get('dry'))
    expect(a.takeGroup).toBe('takes')
    const remaining=manageTracks(revised,[a.id],'remove').next
    expect(remaining.doc.tracks).toEqual([b])
    expect([...remaining.media.keys()]).toEqual(['B'])
    expect(state.media.size).toBe(3)
  })

  it('retains named empty channel routing and automation across split, ripple, arrangement and ZIP',async()=>{
    const {state}=fixture()
    const {next,tracks}=manageTracks(state,[],{create:2,name:'Send'})
    const empty=next.doc.tracks[3]
    Object.assign(empty,{bus:2,recordSafe:true,automation:[{frame:0,gain:1},{frame:128,gain:.5}]})
    const after=edit(next.doc,next.doc.tracks[1].clips[0].id,'split',90)
    expect(after.tracks[3]).toBe(empty)
    const rippled=editTime({doc:after,media:next.media},{from:16,to:48},'remove').next
    expect(rippled.doc.tracks.slice(3).map(t=>t.id)).toEqual(tracks)
    expect(rippled.doc.tracks[3]).toMatchObject({recordSafe:true,clips:[],bus:2,name:'Send 1'})
    expect(rippled.doc.tracks[3].automation!.at(-1)).toEqual({frame:96,gain:.5})
    const editable=await unpack(await archiveAsync(rippled.doc,rippled.media))
    expect(editable.doc.tracks.slice(3)).toEqual(rippled.doc.tracks.slice(3))
    const arranged=await openSession(await desktopArrangement(rippled.doc,rippled.media))
    expect(arranged.doc.tracks[3]).toMatchObject({id:empty.id,recordSafe:true,clips:[],bus:2,automation:rippled.doc.tracks[3].automation})
  })

  it('protects the desktop print and blocks a mixed return with unresolved empty additions',async()=>{
    const original=new Blob([JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tracks:[{id:'x',clips:[]}]})])
    const before=await desktopOverdub(original,[new Float32Array(256)])
    const print=before.doc.desktop!.trackId
    const added=manageTracks(before,[],{create:1,name:'Blank'})
    for(const action of ['mute','toggleMute','toggleSolo','toggleSoloSafe','safe','duplicate','remove'] as const)
      expect(()=>manageTracks(added.next,[print,...added.tracks],action)).toThrow(/editable/)
    const doc=addTake(added.next.doc,'take','Audio',0,256)
    const media=new Map(added.next.media).set('take',[new Float32Array(256)])
    await expect(desktopReturn(doc,media,original)).rejects.toThrow(/fill the empty tracks/)
    expect((await unpack(await archiveAsync(doc,media))).doc).toEqual(doc)
    const resolved=manageTracks({doc,media},added.tracks,'remove').next
    await expect(desktopReturn(resolved.doc,resolved.media,original)).resolves.toBeInstanceOf(Blob)
  })
})

describe('visual track folders',()=>{
  it('preserves linked takes, locked audio, bus settings and folder membership across a noncontiguous move',async()=>{
    const {state,a,b,c}=fixture()
    a.clips[0].locked=true
    const original=structuredClone(state.doc)
    const trackIds=[a.id,c.id]
    const voices=manageTracks(state,trackIds,{folder:['Voices']}).next
    const harmonies=manageTracks(voices,[c.id],{folder:['Voices','Harmony']}).next
    const organized=manageTracks(harmonies,trackIds,{folder:['Vocals']}).next
    const layout=manageTracks(organized,[c.id],{spacer:true}).next
    const moved=manageTracks(layout,trackIds,{move:'after',destination:b.id}).next
    expect(moved.doc.tracks.map(t=>t.id)).toEqual([b.id,a.id,c.id])
    expect(moved.doc.tracks.map(t=>t.folderPath)).toEqual([undefined,['Vocals'],['Vocals','Harmony']])
    expect(moved.doc.tracks[0]).toBe(b)
    expect(moved.doc.tracks[1]).toEqual({...a,folderPath:['Vocals']})
    expect(moved.doc.tracks[2]).toEqual({...c,folderPath:['Vocals','Harmony'],spacer:true})
    expect(moved.doc.tracks[1].clips).toBe(a.clips)
    expect(moved.media).toBe(state.media)
    expect(state.doc).toEqual(original)
    protectLocked(state.doc,moved.doc)
    const duplicate=manageTracks(moved,trackIds,'duplicate').next
    expect(duplicate.doc.tracks[4].folderPath).toEqual(['Vocals','Harmony'])
    expect(await unpack(await archiveAsync(moved.doc,moved.media))).toEqual(moved)
    const restored=await openSession(await desktopArrangement(moved.doc,moved.media))
    expect(restored.doc.tracks[2]).toMatchObject({id:c.id,spacer:true,folderPath:['Vocals','Harmony']})
    expect(restored.doc.tracks[1].clips[0].locked).toBe(true)
  })
  it('anchors an immutable path to every member and removes empty folders with their final member',async()=>{
    const {next,tracks}=manageTracks(empty(),[],{create:3,name:'Drum'})
    const path=['Band','Kit']
    const layout=manageTracks(next,[tracks[0],tracks[2]],{folder:path}).next
    const spaced=manageTracks(layout,[tracks[2]],{spacer:true}).next
    path[0]='Changed'
    expect(spaced.doc.tracks[0].folderPath).toEqual(['Band','Kit'])
    expect(manageTracks(spaced,[tracks[2]],{spacer:true}).next).toBe(spaced)
    const noSpace=manageTracks(spaced,[tracks[2]],{spacer:false}).next
    expect(noSpace).toEqual(layout)
    expect(manageTracks(layout,[tracks[0],tracks[2]],{folder:[]}).next).toEqual(next)
    const remove=manageTracks(spaced,[tracks[0]],'remove').next
    expect((await unpack(await archiveAsync(remove.doc,remove.media))).doc.tracks[1]).toEqual(spaced.doc.tracks[2])
    expect(manageTracks(remove,[tracks[2]],'remove').next.doc.tracks).toEqual([next.doc.tracks[1]])
  })
  it('never edits the desktop print or publishes a partially failed deep rebase',async()=>{
    const original=new Blob([JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tracks:[{id:'x',clips:[]}]})])
    const before=await desktopOverdub(original,[new Float32Array(256)])
    const {next,tracks}=manageTracks(before,[],{create:2,name:'Voice'})
    for(const action of [{folder:['Band']},{spacer:true}])
      expect(()=>manageTracks(next,[before.doc.desktop!.trackId,...tracks],action)).toThrow(/editable/)
    const nested=manageTracks(next,[tracks[1]],{folder:['Group','Voices','Alt']}).next
    expect(()=>manageTracks(nested,tracks,{folder:['Z','Y']})).toThrow(/four/)
    expect(nested.doc.tracks[1].folderPath).toBeUndefined()
    expect(nested.doc.tracks[2].folderPath).toEqual(['Group','Voices','Alt'])
    expect(()=>manageTracks(nested,tracks,{folder:['Group']})).toThrow(/distinct/)
    expect(()=>manageTracks(nested,['missing'],{folder:[]})).toThrow(/selection/)
  })
})

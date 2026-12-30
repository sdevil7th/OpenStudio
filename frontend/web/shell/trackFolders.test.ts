import {expect,it} from 'vitest'
import {addTake,blank,validate} from '../session'
import {extras,restoreSettings} from '../settings'
import {commonFolder,folders} from './trackFolders'

function fixture() {
  const doc=addTake(blank(),'audio','Lead',0,120)
  const media=new Map([['audio',[new Float32Array(120)]]])
  return {doc,media}
}

it('repeats a heading after a gap without losing members or conflating sibling names',()=>{
  const track=fixture().doc.tracks[0]
  const rows=[['Group','Lead'],['Group','Lead'],['Group','Leads'],undefined,['Group','Lead']]
    .map((folderPath,i)=>({...track,id:String(i),folderPath}))
  const tree=folders(rows)
  expect(tree.all).toEqual([
    {path:['Group'],ids:['0','1','2','4']},
    {path:['Group','Lead'],ids:['0','1','4']},
    {path:['Group','Leads'],ids:['2']},
  ])
  expect(tree.headings.map(list=>list.length)).toEqual([2,0,1,0,2])
  expect(tree.headings[0][1]).toBe(tree.headings[4][1])
  expect(commonFolder(rows)).toEqual([])
  expect(commonFolder(rows.slice(0,3))).toEqual(['Group'])
  expect(commonFolder(rows.slice(0,2))).toEqual(['Group','Lead'])
})

it('keeps plain session sidecars unchanged, copies visual settings and accepts four named levels',()=>{
  const {doc,media}=fixture()
  expect(extras(doc)).toBeUndefined()
  const plain=structuredClone(doc)
  doc.tracks[0].folderPath=['Band','A'.repeat(40),'गायन','Ω']
  doc.tracks[0].spacer=true
  validate(doc,media)
  const projection=extras(doc)!
  expect(Object.keys(projection.tracks[0]).sort()).toEqual(['folderPath','id','patterns','spacer'])
  restoreSettings(plain,projection)
  projection.tracks[0].folderPath![0]='Changed'
  expect(plain).toEqual(doc)
  expect(plain.tracks[0].folderPath![0]).toBe('Band')
  const legacy=fixture().doc
  legacy.tracks[0].layers=true
  expect(Object.keys(extras(legacy)!.tracks[0]).sort()).toEqual(['id','layers','patterns'])
})

it('rejects untrusted or oversize settings in both direct snapshots and ZIP metadata before mutating the destination',()=>{
  for(const invalid of [
    ...[[],{},null,'Top',[' '],['A '],[' A'],['a','a'],['a','b','c','d','e'],['/'.repeat(2)],
      ['›'],['\u202e'],['bad\nlabel'],['A'.repeat(41)],[0],Array(2)].map(folderPath=>({folderPath})),
    {spacer:false},{spacer:1},{spacer:'true'},{spacer:null},
  ]) {
    const {doc,media}=fixture()
    const original=structuredClone(doc)
    const tracks=[{id:doc.tracks[0].id,patterns:[null],...invalid}]
    expect(()=>restoreSettings(doc,{version:2,bank:[],tracks})).toThrow()
    expect(doc).toEqual(original)
    Object.assign(doc.tracks[0],invalid)
    expect(()=>validate(doc,media)).toThrow()
  }
})

it('rebases an explicitly selected subtree from its root even when only one child contains tracks',async()=>{
  const {manageTracks}=await import('./trackActions')
  const {doc,media}=fixture()
  const id=doc.tracks[0].id
  doc.tracks[0].folderPath=['Band','Voices']
  const result=manageTracks({doc,media},[id],{folder:['New'],from:['Band']})
  expect(result.next.doc.tracks[0].folderPath).toEqual(['New','Voices'])
  const more=addTake(doc,'audio','More',0,120)
  more.tracks[1].folderPath=['Band','Harmony']
  expect(()=>manageTracks({doc:more,media},[id],{folder:[],from:['Band']})).toThrow(/members changed/)
  expect(()=>manageTracks({doc,media},[id],{folder:[],from:['Wrong']})).toThrow(/members changed/)
})

it('renames, reparents and dissolves one folder level with nonadjacent tracks, preserving descendants, routing, and clips',async()=>{
  const {manageTracks}=await import('./trackActions')
  const {doc,media}=fixture()
  const base=doc.tracks[0]
  const paths=[['Band','Choir','Alto'],['Strings'],['Band','Choir'],['Band','Keys']]
  doc.tracks=paths.map((folderPath,i)=>({...base,id:String(i),folderPath,clips:i?[]:base.clips,recordSafe:true,spacer:true}))
  const ids=['2','0']
  const from=['Band','Choir']
  const renamed=manageTracks({doc,media},ids,{folder:'rename',from,name:'Voices'})
  expect(renamed.tracks).toEqual(['0','2'])
  const moved=manageTracks(renamed.next,ids,{folder:'move',from:['Band','Voices'],parent:['Strings']})
  const rows=moved.next.doc.tracks
  expect(rows.map(t=>t.folderPath)).toEqual([['Strings','Voices','Alto'],['Strings'],['Strings','Voices'],['Band','Keys']])
  expect(rows.map(t=>t.id)).toEqual(doc.tracks.map(t=>t.id))
  expect(rows[0]).toEqual({...doc.tracks[0],folderPath:['Strings','Voices','Alto']})
  expect(rows[1]).toBe(doc.tracks[1])
  expect(rows[0].clips).toBe(base.clips)
  expect(moved.next.media).toBe(media)
  const dissolved=manageTracks(moved.next,ids,{folder:'dissolve',from:['Strings','Voices']})
  expect(dissolved.next.doc.tracks.map(t=>t.folderPath)).toEqual([['Strings','Alto'],['Strings'],['Strings'],['Band','Keys']])
  expect(doc.tracks.map(t=>t.folderPath)).toEqual(paths)
})

it('refuses folder merges, self moves, moved members, stale parents and excessive depth atomically',async()=>{
  const {manageTracks}=await import('./trackActions')
  const {doc,media}=fixture()
  const paths=[['A','B','Child'],['A','Child'],['A','C'],['Other','B'],['X','Y','Z']]
  doc.tracks=paths.map((folderPath,i)=>({...doc.tracks[0],id:String(i),folderPath,clips:[]}))
  const from=['A','B']
  const run=(parent:string[])=>manageTracks({doc,media},['0'],{folder:'move',from,parent})
  expect(()=>run(['Other'])).toThrow(/already exists/)
  expect(()=>run(['A','B','Child'])).toThrow(/outside/)
  expect(()=>run(['X','Y','Z'])).toThrow(/four/)
  expect(()=>run(['Missing'])).toThrow(/no longer/)
  expect(()=>manageTracks({doc,media},['0'],{folder:'rename',from,name:'C'})).toThrow(/already exists/)
  expect(()=>manageTracks({doc,media},['0'],{folder:'rename',from,name:'\u200b'})).toThrow(/visible/)
  expect(()=>manageTracks({doc,media},['0'],{folder:['\u200d']})).toThrow(/visible/)
  expect(()=>manageTracks({doc,media},['0'],{folder:'dissolve',from})).toThrow(/child folder/)
  expect(()=>manageTracks({doc,media},['0'],{folder:'rename',from:['A'],name:'Wrong'})).toThrow(/members changed/)
  expect(doc.tracks.map(t=>t.folderPath)).toEqual(paths)
})

it('creates beside a known editable row, inherits only the folder, and fails on stale paths or the desktop print',async()=>{
  const {manageTracks}=await import('./trackActions')
  const {doc,media}=fixture()
  const track=doc.tracks[0]
  Object.assign(track,{folderPath:['Band','Horns'],muted:true,recordSafe:true,spacer:true,volume:.7})
  const beside={id:track.id,side:'before' as const,path:['Band','Horns']}
  const action={create:2,name:'FX',beside}
  const added=manageTracks({doc,media},[],action)
  expect(added.next.doc.tracks.map(t=>t.name)).toEqual(['FX 1','FX 2','Lead'])
  const [first,second,last]=added.next.doc.tracks
  expect(first).toMatchObject({folderPath:beside.path,muted:false,soloed:false,volume:1,clips:[]})
  expect(first).not.toHaveProperty('spacer')
  expect(first).not.toHaveProperty('recordSafe')
  expect(first.folderPath).not.toBe(second.folderPath)
  expect(last).toBe(track)
  expect(added.tracks).toEqual([first.id,second.id])
  const more=manageTracks(added.next,[],{...action,beside:{...beside,id:first.id,side:'after'}})
  expect(more.next.doc.tracks[3]).toBe(second)
  expect(()=>manageTracks({doc,media},[],{...action,beside:{...beside,path:[]}})).toThrow(/neighbouring/)
  expect(()=>manageTracks({doc,media},[],{...action,beside:{...beside,id:'missing'}})).toThrow(/neighbouring/)
  doc.desktop={trackId:track.id} as typeof doc.desktop
  expect(()=>manageTracks({doc,media},[],action)).toThrow(/neighbouring/)
})

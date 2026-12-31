import {expect,it,vi} from 'vitest'
import {addTake,blank} from '../../session'
import {createMirror,listMirror,mirrorLimits,saveMirror,type Mirror,type MirrorIndex} from '../mirror'
import {importCode,newCode} from '../private'
import {capacity,limitText} from './capacity'
import {CloudFiles,type Link} from './files'
import type {Remote} from './transport'

const index:MirrorIndex={space:'space',project:'private-id',used:2048,incomplete:0,
  rows:[{head:true,id:'A',title:'Private',bytes:4096,saved:1}],
  usage:{bytes:2256,objects:3,metadata:1024,versions:1}}

it('uses existing catalog totals for two revisions with shared audio, including marker and metadata exactly once',async()=>{
  const files=new Map<string,Blob>()
  const list=vi.fn(async()=>new Map([...files].map(([name,data])=>[name,{size:data.size,version:'one'}])))
  const read=vi.fn(async(name:string)=>files.get(name)!)
  const remote:Remote={inspect:async()=>{},list,read,create:async(name,value)=>{files.set(name,value)}}
  const link:Link={auth:{provider:'huggingface',id:'test'},destination:{owner:'owner',id:'test',label:'Label'},pins:new Map()}
  const where={directory:new CloudFiles(remote,link),key:await importCode(newCode())}
  const doc=addTake(blank(),'sound','Voice',0,128)
  const media=new Map([['sound',[new Float32Array(128).fill(.25)]]])
  await where.directory.refresh()
  let mirror:Mirror=await createMirror(where,doc.id)
  for(const n of [1,2]) await saveMirror(where,mirror,{doc,media},n,n-1,async latest=>{mirror=latest})
  list.mockClear()
  const data=await listMirror(where)
  const total=[...files.values()].reduce((n,file)=>n+file.size,0)
  const metadata=[...files].reduce((n,[name,file])=>name.endsWith('.osrevision')?n+file.size:n,0)
  expect(data.usage).toEqual({bytes:total,metadata,objects:files.size,versions:2})
  expect(data.used+files.get('OpenStudio.osmirror')!.size).toBe(total)
  const requests=read.mock.calls.length
  const view=capacity(data,'huggingface')
  expect(view.items).toHaveLength(4)
  expect(view.warning).toBeUndefined()
  expect(view.history).toMatch(/never deletes/)
  expect(list).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(requests)
})

it('uses separate object, byte, metadata and version limits, including files pending retirement',()=>{
  expect(limitText).toBe('1,152 MiB · 8,192 objects · 512 versions · 16 MiB of history metadata')
  for(const key of ['objects','bytes','metadata','versions'] as const) {
    const usage={bytes:32000000,objects:600,versions:42,metadata:1024,[key]:mirrorLimits[key]}
    const full=capacity({...index,used:usage.bytes-200,usage},'huggingface')
    expect(full.warning).toMatch(/limit reached/)
    expect(full.full).toBe(true)
    expect(capacity({...index,used:usage.bytes-200,usage:{...usage,[key]:usage[key]+1}},'google').full).toBe(true)
    expect(full.items.filter(item=>item.full)).toHaveLength(1)
    expect(full.items.find(item=>item.full)?.left).toMatch(/^0/)
    const nearly={...usage,[key]:mirrorLimits[key]-1}
    const near=capacity({...index,used:nearly.bytes-200,usage:nearly},'google')
    expect(near.warning).toMatch(/90%/)
    expect(near.full).toBe(false)
    expect(near.items.find(item=>item.near)?.left).toMatch(/^1( B)?$/)
  }
})

it('keeps account, project and cleanup state distinct and hides invalid or legacy totals',()=>{
  expect(capacity(index,'google').history).toMatch(/off/)
  expect(capacity({...index,cleanup:true},'google').history).toMatch(/Drive trash/)
  expect(capacity({...index,cleanup:true},'huggingface').history).toMatch(/never deletes/)
  expect(capacity({...index,usage:undefined},'google').items).toEqual([])
  for(const usage of [{...index.usage!,metadata:-1},{...index.usage!,objects:NaN},{...index.usage!,bytes:10}]){
    const view=capacity({...index,usage},'huggingface')
    expect(view.items).toEqual([])
    expect(view.warning).toBeUndefined()
    expect(JSON.stringify(view)).not.toContain('private-id')
  }
})

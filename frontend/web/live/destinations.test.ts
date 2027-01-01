import { describe,it,expect } from 'vitest'
import { archiveAsync,unpack } from '../archive'
import { recordedTake, type Snapshot } from '../library'
import { addTake,blank,validate } from '../session'
import { afterTake,checkArmed,layerRoute,routeTake,checkTargets,unavailable } from './destinations'

function example() {
  const doc=addTake(addTake(blank(),'first','Keys',0,200),'second','Guitar',0,200)
  const media:Snapshot['media']=new Map([['first',[new Float32Array(200).fill(.125)]],['second',[new Float32Array(200).fill(.2)]]])
  const raw=recordedTake({doc,media},{asset:'left',secondAsset:'right',name:'Pair',start:50,channels:2},
    [new Float32Array(100).fill(.4),new Float32Array(100).fill(-.1)])
  return {doc,media,raw,targets:doc.tracks.map(t=>t.id).reverse()}
}
describe('one-take routing',()=>{
  for(const replace of [false,true]) it((replace?'mutes only the overlap':'layers both takes')+' without modifying the journal',async()=>{
    const {doc,raw,targets}=example()
    const original=structuredClone(raw)
    const next=routeTake(doc,raw,{targets,replace})
    expect(raw).toEqual(original)
    const copy=await unpack(await archiveAsync(next.doc,next.media))
    expect(copy.doc.tracks).toHaveLength(2)
    for(const [i,t] of copy.doc.tracks.entries()) {
      expect(t.layers).toBe(true)
      expect(t.clips.find(c=>c.asset===(i?'left':'right'))).toMatchObject({start:50,length:100,offset:0})
      const old=t.clips.filter(c=>c.asset===(i?'second':'first'))
      expect(old.map(c=>[c.start,c.offset,c.length,!!c.level?.muted])).toEqual(replace?
        [[0,0,50,false],[50,50,100,true],[150,150,50,false]]:[[0,0,200,false]])
    }
  })
  it('preserves a new mono track for the other input and refuses a duplicate target',()=>{
    const {doc,raw,targets}=example()
    const next=routeTake(doc,raw,{targets:[targets[0],''],replace:false})
    expect(next.doc.tracks).toHaveLength(3)
    expect(next.doc.tracks[2].clips[0].asset).toBe('right')
    expect(()=>routeTake(doc,raw,{targets:[targets[0],targets[0]],replace:false})).toThrow()
  })
  it('checks record-safe both before capture and at routing, including after ZIP restore',async()=>{
    const {doc,raw,media,targets}=example()
    doc.tracks[1].recordSafe=true
    const plan={targets,replace:true}
    expect(()=>checkTargets(doc,plan,2)).toThrow()
    expect(()=>routeTake(doc,raw,plan)).toThrow()
    const copy=await unpack(await archiveAsync(doc,media))
    expect(unavailable(copy.doc,copy.doc.tracks[1])).toBe('Record-safe')
    expect(()=>checkTargets(copy.doc,plan,2)).toThrow()
    Object.assign(doc.tracks[1],{recordSafe:'false'})
    expect(()=>validate(doc,media)).toThrow(/record-safe/)
  })
  it('rejects missing, locked, grouped and full destinations before recording',()=>{
    const {doc,targets}=example()
    const check=()=>checkTargets(doc,{targets,replace:false},2)
    const t=doc.tracks[0],c=t.clips[0]
    t.clips=[{...c,locked:true}]
    expect(check).toThrow()
    t.clips=[{...c,groupId:'g'}]
    expect(check).toThrow()
    t.clips=[c,c,c,c]
    expect(check).toThrow()
    doc.tracks.shift()
    expect(check).toThrow()
  })
})

describe('repeat layer assignments in the current window',()=>{
  const input={mode:'stereo' as const,separate:true as const,device:'qa-interface',deviceLabel:'Test inputs'}
  it('does not reuse defaults, reordered pins, another document or a changed destination',()=>{
    const {doc,targets}=example()
    for(const device of [undefined,'default','communications'])
      expect(layerRoute(doc,{...input,device},targets)).toBeUndefined()
    const plan={targets,replace:false,repeatLayer:layerRoute(doc,input,targets)}
    checkArmed(doc,plan,input)
    for(const change of [{device:undefined},{device:'other'},{deviceLabel:'Different inputs'},
      {mode:'left' as const},{patch:{width:2,left:2,right:1}},{safe:true as const},{separate:undefined}])
      expect(()=>checkArmed(doc,plan,{...input,...change})).toThrow()
    expect(()=>checkArmed({...doc,id:'other'},plan,input)).toThrow()
    expect(()=>checkArmed(doc,{...plan,targets:targets.slice().reverse()},input)).toThrow()
    expect(()=>checkArmed(doc,{...plan,replace:true},input)).toThrow(/one take/)
  })
  it('keeps only a successful unretired layer, never a Replace, cancelled or interrupted take',async()=>{
    const {doc,targets,raw}=example()
    const plan={targets,replace:false,repeatLayer:layerRoute(doc,input,targets)}
    expect(afterTake(plan,plan,true)).toBe(plan)
    expect(afterTake(plan,plan,false)).toBeUndefined()
    expect(afterTake(plan,undefined,true)).toBeUndefined()
    expect(afterTake(plan,{...plan},true)).toBeUndefined()
    for(const other of [{...plan,replace:true},{targets,replace:false}]){
      expect(afterTake(other,other,true)).toBeUndefined()
    }
    const next=routeTake(doc,raw,plan)
    const copy=await unpack(await archiveAsync(next.doc,next.media))
    expect(JSON.stringify(copy.doc)).not.toContain(input.device)
    expect(JSON.stringify(copy.doc)).not.toContain('repeatLayer')
    checkArmed(next.doc,plan,input)
    next.doc.tracks[0].recordSafe=true
    expect(()=>checkArmed(next.doc,plan,input)).toThrow()
  })
})

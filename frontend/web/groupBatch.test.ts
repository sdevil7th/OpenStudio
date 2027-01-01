import {it,expect} from 'vitest'
import {addTake,blank,validate} from './session'
import {routeBatch} from './groupBatch'
import {groupPath,routeGroup,signalPath} from './groups'
import {archiveAsync,unpack} from './archive'

it('routes multiple sources through nested groups without resetting existing sends or their envelopes',async()=>{
  const doc=routeGroup(addTake(addTake(blank(),'a','A',0,960),'b','B',0,960),1,2)
  const media=new Map(['a','b'].map(k=>[k,[new Float32Array(960)]]))
  const ids=new Set(doc.tracks.map(t=>t.id))
  const one=new Set([doc.tracks[0].id])
  const main=routeBatch(doc,ids,1,'main')
  expect(doc.tracks.map(t=>t.bus)).toEqual([undefined,undefined])
  expect(main.tracks.map(t=>groupPath(main,t.bus).mask)).toEqual([6,6])
  main.tracks[0].sendLines=[{bus:0,automation:[{frame:0,gain:.1}]}]
  const aux=routeBatch(main,ids,0,'pre')
  validate(aux,media)
  expect(signalPath(aux,aux.tracks[1],false,aux.tracks[1].sends![0])).toMatchObject({mask:1,gain:.25,pre:true})
  const muted=routeBatch(aux,ids,0,'mute')
  const adjusted=routeBatch(muted,ids,0,'level',.62)
  expect(adjusted.tracks[0].sendLines).toBe(aux.tracks[0].sendLines)
  expect(adjusted.tracks.every(t=>t.sends?.[0].muted&&t.sends?.[0].pre&&t.sends[0].gain===.62)).toBe(true)
  expect(routeBatch(muted,ids,0,'unmute')).toEqual(aux)
  expect(()=>routeBatch(aux,ids,0,'level',NaN)).toThrow(/send level/)
  const first=routeBatch(aux,one,0,'remove')
  expect(first.tracks[0].sends).toBeUndefined()
  expect(first.tracks[1]).toBe(aux.tracks[1])
  expect(()=>routeBatch(first,ids,0,'main')).toThrow(/Routing/)
  expect(()=>routeBatch(main,new Set([...ids,'stale']),0,'post')).toThrow(/changed/)
  expect(()=>routeBatch(main,ids,1,'post')).toThrow(/Routing/)
  expect(()=>routeBatch(main,ids,4,'post')).toThrow(/Choose/)
  const reset=routeBatch(first,ids,1,'master')
  const saved=(await unpack(await archiveAsync(reset,media))).doc
  expect(saved.tracks.map(t=>t.bus)).toEqual([undefined,undefined])
  expect(saved.tracks[0].sendLines).toEqual(main.tracks[0].sendLines)
  expect(saved.tracks[1].sends).toEqual(aux.tracks[1].sends)
})

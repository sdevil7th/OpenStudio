import {expect,it,vi} from 'vitest'
import {blank,RATE,validate} from '../session'
import {wav} from '../wav'
import {arrangeLoops,loopMap,tags,type Loop} from './loopIdeas'

const file=(name:string,seconds:number)=>new File([wav([new Float32Array(seconds*RATE).fill(.1)])],name)
const value:Loop={file:file('Bass.wav',1),key:3,bpm:'120',id:'bass',section:0}

it('reads explicit tags, keeps unknown timing and avoids mode guesses',()=>{
  expect(tags('Lead-Ebmin-104.5BPM.wav')).toEqual({key:15,bpm:'104.5'})
  expect(tags('Piano_Am_80 bpm.wav')).toEqual({key:21,bpm:'80'})
  expect(tags('Take 3 at 8 PM.wav')).toEqual({key:-1,bpm:''})
  expect(()=>loopMap(blank(),0,RATE,value,14)).toThrow(/major and minor/)
  expect(loopMap(blank(),0,RATE,{...value,bpm:''},-1).changed).toBe(false)
})

it('matches project tempo markers using exact frame anchors and shortest root distance',()=>{
  const doc={...blank(),tempo:120,tempoMarkers:[{id:'a',frame:RATE+999,tempo:80}]}
  const map=loopMap(doc,999,2*RATE,{...value,key:11},0)
  expect(map.semitones).toBe(1)
  expect(map.map).toEqual([{source:0,target:0},{source:RATE,target:RATE},{source:2*RATE,target:120000}])
})

it('stacks a section, places the next after its longest lane, and never commits a partial result',async()=>{
  const context={state:{doc:blank(),media:new Map()},frame:123,budget:10*1024*1024,commit:vi.fn()}
  const input=[value,{...value,id:'drums',file:file('Drums.wav',2)},{...value,id:'keys',file:file('Keys.wav',1),section:2}]
  const {snapshot,selected}=await arrangeLoops(context,input,-1,new AbortController().signal,vi.fn())
  validate(snapshot.doc,snapshot.media)
  expect(snapshot.doc.tracks.map(t=>t.clips[0].start)).toEqual([123,123,96123])
  expect(selected).toHaveLength(3)
  expect(context.state.doc.tracks).toEqual([])
  await expect(arrangeLoops({...context,budget:RATE*5},input,-1,new AbortController().signal,vi.fn())).rejects.toThrow(/space/)
  await expect(arrangeLoops(context,input,-1,AbortSignal.abort(),vi.fn())).rejects.toMatchObject({name:'AbortError'})
  expect(context.commit).not.toHaveBeenCalled()
})

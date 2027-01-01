import { expect, it } from 'vitest'
import { emptyPattern, patternFrames } from '../instruments/pattern'
import { addTake, blank, RATE } from '../session'
import { members, setClipOption } from './clipPolicy'
import { insideSelection } from './insideSelection'

it('includes whole audio and pattern clips in project order, even on muted and layered tracks',()=>{
  const pattern=emptyPattern()
  const from=RATE,to=from+patternFrames(pattern)
  let doc=addTake(blank(),'print','Desktop print',0,to+RATE)
  doc.desktop={version:1,trackId:doc.tracks[0].id,projectHash:'a'.repeat(64)}
  doc=addTake(doc,'a','Audio',from+2,to-from-2)
  doc=addTake(doc,'b','Keys',from,to-from)
  const audio=doc.tracks[1], keys=doc.tracks[2]
  keys.clips[0].pattern=pattern
  keys.muted=true
  audio.layers=true
  const sample=audio.clips[0]
  audio.clips.push(
    {...sample,id:'ends-at-in',start:0,length:from},
    {...sample,id:'starts-at-out',start:to,length:1},
    {...sample,id:'early',start:from-1,length:2},
    {...sample,id:'late',start:to-1,length:2},
    {...sample,id:'first-frame',start:from,length:1},
  )
  const original=structuredClone(doc)
  expect(insideSelection(doc,{from,to},true).ids).toEqual([sample.id,'first-frame',keys.clips[0].id])
  expect(insideSelection(doc,{from,to:from+1},true).ids).toEqual(['first-frame'])
  expect(insideSelection(doc,{from:0,to:to+RATE},true).ids).toHaveLength(7)
  expect(doc).toEqual(original)
})

it('keeps group extensions separate, counts locks and allows a gap to clear selection',()=>{
  const doc=addTake(addTake(blank(),'a','Lead',100,100),'b','Room',250,200)
  const [a,b]=doc.tracks.map(t=>t.clips[0].id)
  const group=setClipOption(doc,new Set([a,b]),'group')
  const locked=setClipOption(group,new Set([b]),'lock')
  const span={from:100,to:200}
  const match=insideSelection(locked,span,true)
  expect(match).toEqual({ids:[a],outside:1,locked:1})
  expect(members(locked,match.ids,true).map(c=>c.id)).toEqual([a,b])
  expect(insideSelection(locked,span,false)).toEqual({ids:[a],outside:0,locked:0})
  expect(insideSelection(locked,{from:250,to:450},false)).toEqual({ids:[b],outside:0,locked:1})
  expect(insideSelection(locked,{from:200,to:250},true)).toEqual({ids:[],outside:0,locked:0})
  expect(insideSelection(locked,{from:0,to:NaN},true).ids).toEqual([])
})

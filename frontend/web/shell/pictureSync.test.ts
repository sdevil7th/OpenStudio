import {it,expect,vi} from 'vitest'
import {alignPicture,pictureGrids,pictureStep,clockWindow,clockSummary,picturePosition,pictureOffset,matches,sourceTrim,validTrim,remember,recall,unlinkPicture} from './pictureSync'
import {rangeSeconds} from '../stream/range'
import {RATE,FRAME_LIMIT} from '../session'

it('keeps signed frame offsets through decimal edits and rejects invalid starts',()=>{
  for(const at of [0,1,-1,-RATE*61+1,FRAME_LIMIT,-FRAME_LIMIT])
    expect(pictureOffset(rangeSeconds(at))).toBe(at)
  for(const value of ['', 'Infinity','1801','-1801'])expect(()=>pictureOffset(value)).toThrow()
})
it('tracks stopped seeks, loops, external rates, picture boundaries and negative offsets',()=>{
  expect(picturePosition(RATE,0,3,0,0)).toEqual({position:1,seek:true,play:false})
  expect(picturePosition(RATE,0,3,2.85,.5)).toEqual({position:1,seek:true,play:true})
  expect(picturePosition(RATE,0,3,1.05,2)).toEqual({position:1,seek:false,play:true})
  expect(picturePosition(0,RATE,3,1,1)).toEqual({position:0,seek:true,play:false})
  expect(picturePosition(0,-RATE,3,0,1)).toEqual({position:1,seek:true,play:true})
  expect(picturePosition(4*RATE,0,3,0,1)).toEqual({position:3,seek:true,play:false})
})
it('asks again for a changed local picture even when its name still matches',()=>{
  const file=new File(['fixture'],'blue.webm',{lastModified:1234})
  const saved={name:file.name,size:file.size,modified:file.lastModified,at:0}
  expect(matches(file,saved)).toBe(true)
  expect(matches(file,{...saved,modified:1235})).toBe(false)
  expect(matches(file,{...saved,size:1})).toBe(false)
})

it('keeps only the last twenty signed clock samples and clears invalid measurements',()=>{
  let values:number[]=[]
  for(let i=0;i<32;i++)values=clockWindow(values,i-18.2)
  expect(values).toHaveLength(20)
  expect(clockSummary(values)).toBe('Last 20 · -6 to +13 ms')
  expect(clockSummary(clockWindow(values,NaN))).toBe('')
})

it('aligns the source trim to the project start, holds its edges and handles negative offsets without moving the file',()=>{
  const trim={from:RATE/2,to:2*RATE}
  expect(sourceTrim('.5','2',3*RATE)).toEqual(trim)
  expect(sourceTrim('0','3',3*RATE)).toBeUndefined()
  expect(sourceTrim(rangeSeconds(1),rangeSeconds(2),3*RATE)).toEqual({from:1,to:2})
  for(const [from,to] of [['','2'],['1',''],['1','1'],['-1','2'],['2','1'],['0','4'],['NaN','2']])
    expect(()=>sourceTrim(from,to,3*RATE)).toThrow(/source out/)
  expect(validTrim(trim,RATE)).toBe(false)
  expect(picturePosition(0,RATE,3,0,1,trim)).toEqual({position:.5,seek:true,play:false})
  expect(picturePosition(RATE,RATE,3,.5,1,trim)).toEqual({position:.5,seek:false,play:true})
  expect(picturePosition(0,-RATE,3,.5,1,trim)).toEqual({position:1.5,seek:true,play:true})
  expect(picturePosition(2.5*RATE-1,RATE,3,2,1,trim).play).toBe(true)
  expect(picturePosition(2.5*RATE,RATE,3,2,1,trim)).toEqual({position:2,seek:false,play:false})
  expect(picturePosition(4*RATE,RATE,3,0,1,trim)).toEqual({position:2,seek:true,play:false})
})

it('keeps the trim only in the opted-in device hint, suppresses malformed points and reads legacy metadata',()=>{
  const saved=new Map<string,string>()
  vi.stubGlobal('localStorage',{setItem:(k:string,v:string)=>saved.set(k,v),getItem:(k:string)=>saved.get(k),removeItem:(k:string)=>saved.delete(k)})
  try{
    const file=new File(['fixture'],'blue.webm',{lastModified:1234})
    const base={file,at:-123,length:12000}
    const trim={from:12,to:8000}
    remember('a',{...base,trim})
    expect(recall('a')).toEqual({name:file.name,size:file.size,modified:1234,at:-123,trim})
    expect(recall('b')).toBeUndefined()
    saved.set([...saved.keys()][0],JSON.stringify({...recall('a'),trim:{from:7,to:4}}))
    expect(recall('a')).toBeUndefined()
    remember('a',base)
    expect(recall('a')).toEqual({name:file.name,size:file.size,modified:1234,at:-123})
    remember('a')
    expect(recall('a')).toBeUndefined()
  }finally{vi.unstubAllGlobals()}
})

it('aligns a source moment to the playhead within the half-open trim and never silently clamps',()=>{
  const trim={from:RATE,to:3*RATE}
  const at=alignPicture(1,'2',4*RATE,trim)
  expect(at).toBe(1-RATE)
  expect(picturePosition(1,at,4,0,0,trim).position).toBe(2)
  expect(alignPicture(RATE,'1',4*RATE,trim)).toBe(RATE)
  expect(alignPicture(0,'0',RATE)).toBe(0)
  for(const source of ['','NaN','0.9999','3','4'])expect(()=>alignPicture(0,source,4*RATE,trim)).toThrow(/source time/)
  expect(()=>alignPicture(-1,'1',4*RATE,trim)).toThrow()
  expect(()=>alignPicture(0,'1801',2*FRAME_LIMIT)).toThrow(/1800/)
})

it('steps all picture grids from the exact origin without accumulating fractional frame error',()=>{
  for(const [grid,num,den] of pictureGrids){
    const anchor=47
    expect(pictureStep(anchor,0,grid)).toBe(anchor)
    for(const count of [-10000,-1,1,10000]){
      const exact=anchor+count*RATE*den/num
      expect(Math.abs(pictureStep(anchor,count,grid)-exact)).toBeLessThanOrEqual(.5)
    }
  }
  expect(pictureStep(0,30000,'29.97')).toBe(1001*RATE)
  expect(pictureStep(0,60000,'59.94')).toBe(1001*RATE)
  expect(()=>pictureStep(FRAME_LIMIT,1,'24')).toThrow(/1800/)
  expect(()=>pictureStep(-FRAME_LIMIT,-1,'24')).toThrow(/1800/)
  expect(()=>pictureStep(0,1,'23')).toThrow()
  expect(()=>pictureStep(0,.5,'24')).toThrow()
})

it.each(['forgotten','shifted','replaced','new'])('protects a %s link during delayed reference checks and Forget',change=>{
  let stored:string|null=null
  vi.stubGlobal('localStorage',{setItem:(_:string,v:string)=>{stored=v},getItem:()=>stored,removeItem:()=>{stored=null}})
  try{
    const file=new File(['fixture'],'blue.webm',{lastModified:1234})
    const linked={file,at:22,length:12000}
    if(change!=='new')remember('project',linked)
    const expected=recall('project')
    if(change==='forgotten')remember('project')
    else if(change==='shifted')remember('project',{...linked,at:23})
    else remember('project',{...linked,file:new File(['fixture'],'green.webm',{lastModified:1234})})
    const newer=stored
    const saved=remember('project',{...linked,at:72},{expected})
    expect(stored).toBe(newer)
    expect(saved).toBe(false)
    expect(remember('project',undefined,{expected})).toBe(false)
    expect(stored).toBe(newer)
    expect(remember('project',linked,{expected:recall('project')})).toBe(true)
    expect(recall('project')?.at).toBe(22)
    expect(remember('project',undefined,{expected:recall('project')})).toBe(true)
    expect(stored).toBeNull()
  }finally{vi.unstubAllGlobals()}
})

it('unlinks only the active picture timing, leaving a newer device edit alone',()=>{
  let stored:string|null=null
  const removeItem=vi.fn(()=>{stored=null})
  vi.stubGlobal('localStorage',{setItem:(_:string,v:string)=>{stored=v},getItem:()=>stored,removeItem})
  try{
    const open={file:new File(['fixture'],'review.webm',{lastModified:1234}),at:20,length:12000}
    expect(unlinkPicture('project',open)).toBe(true)
    const shifted={...open,at:32}
    remember('project',shifted)
    expect(unlinkPicture('project',open)).toBe(false)
    expect(recall('project')?.at).toBe(32)
    expect(removeItem).not.toHaveBeenCalled()
    expect(unlinkPicture('project',shifted)).toBe(true)
    expect(removeItem).toHaveBeenCalledOnce()
    expect(stored).toBeNull()
  }finally{vi.unstubAllGlobals()}
})

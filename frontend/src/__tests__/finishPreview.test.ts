import {afterEach,expect,it,vi} from 'vitest'
import {nativeBridge} from '../services/NativeBridge'
import {analysisWindows,finishRequests,previewLevels,previewPassage,renderSerial,finishQueueIdle} from '../utils/finishPreview'
import {preset} from '../utils/masterFinish'
import {suggest} from '../utils/mixProposal'

afterEach(()=>{vi.restoreAllMocks()})

it('samples independent short windows and spreads the read budget over long clips',()=>{
  const a={duration:1},b={duration:8}
  expect(analysisWindows([a])).toEqual([{clip:a,start:0,length:1}])
  expect(analysisWindows([a,b])).toEqual([{clip:a,start:0,length:1},
    {clip:b,start:0,length:2},{clip:b,start:6,length:2}])
  expect(analysisWindows([b]).map(w=>w.start)).toEqual([0,3,6])
  expect(analysisWindows([a,a,b,a,b,a])).toHaveLength(3)
})

it('matches the same selected frames, preserves two seconds of preroll, and excludes pinned channels',()=>{
  const voice=suggest({id:'voice',db:0,pan:0,name:'Lead',rms:.42,peak:.97,ceiling:12})
  const passage=previewPassage(56,4,{start:7.125,end:40})
  expect(passage).toEqual({start:7.125,end:15.125})
  const {dry,wet,skip,frames}=finishRequests(passage,105.5,preset('Spiral'),
    [{...voice,eq:true,compress:true},{...voice,id:'bass',pin:true}],false)
  expect(dry).toEqual({start:5.125,end:15.125})
  expect(wet).toMatchObject({...dry,tracks:[{id:'voice',db:-3,pan:0}]})
  expect(wet.tracks![0].strip).toHaveLength(3)
  expect(wet.finish).toHaveLength(12)
  expect(skip).toBe(96000)
  expect(frames).toBe(384000)
  expect(previewPassage(3,1)).toEqual({start:0,end:3})
  expect(previewPassage(40,39)).toEqual({start:32,end:40})
  expect(()=>finishRequests({start:-1,end:3},120,undefined,[],false)).toThrow()
  expect(()=>finishRequests({start:0,end:8.5},120,undefined,[],false)).toThrow()
})

it('applies preview-only compensation to the louder passage and never boosts either side',()=>{
  const quiet={integrated:-21,rms:.25,peakDb:-4}, loud={integrated:-15,rms:.25,peakDb:1}
  const matched=previewLevels(quiet,loud)
  expect(matched.dry).toBe(1)
  expect(matched.relative).toBeCloseTo(10**(-1/20))
  expect(matched.wet).toBeCloseTo(10**(-6/20))
  expect(matched.label).toContain('LUFS')
  expect(previewLevels({rms:.1},{rms:.05}).dry).toBeCloseTo(.5)
  expect(previewLevels({rms:0},loud).wet).toBeCloseTo(10**(-1/20))
  expect(previewLevels({rms:0},loud).label).toContain('silent')
  expect(()=>previewLevels({rms:0},{rms:0})).toThrow(/No sound/)
  const clipped=previewLevels({...quiet,peakDb:4},loud)
  expect(clipped.dry).toBeCloseTo(10**(-4/20))
  expect(clipped.wet).toBeCloseTo(10**(-10/20))
})

it('waits for the previous native job to retire and skips superseded requests',async()=>{
  let retire!:()=>void
  const render=vi.spyOn(nativeBridge,'renderFinishWindow')
    .mockImplementationOnce(()=>new Promise(resolve=>{retire=()=>resolve('old')}))
    .mockResolvedValue('new')
  const old=new AbortController(),stale=new AbortController()
  const prior=renderSerial({start:0,end:3},old.signal)
  await Promise.resolve()
  old.abort()
  const next=renderSerial({start:0,end:2},stale.signal)
  stale.abort()
  const final=renderSerial({start:2,end:4},new AbortController().signal)
  expect(render).toHaveBeenCalledTimes(1)
  retire()
  await prior
  await expect(next).rejects.toMatchObject({name:'AbortError'})
  expect(await final).toBe('new')
  await finishQueueIdle()
  expect(render).toHaveBeenCalledTimes(2)
})

it('reserves a preview without cancelling a tentative automation edit',async()=>{
  const preflight=vi.fn().mockResolvedValue(true)
  const render=vi.fn().mockResolvedValue('')
  vi.stubGlobal('window',{__JUCE__:{backend:{renderFinishWindow:render}}})
  try {
    const Bridge=nativeBridge.constructor as new()=>typeof nativeBridge
    const bridge=new Bridge()
    bridge.setAutomationSnapshotGuard(preflight)
    const result=bridge.renderFinishWindow({start:0,end:1},new AbortController().signal)
    expect(bridge.hasAutomationSnapshotRequest()).toBe(true)
    await expect(result).rejects.toThrow(/automation edits/)
    expect(render).toHaveBeenCalledTimes(1)
    expect(preflight).not.toHaveBeenCalled()
    expect(bridge.hasAutomationSnapshotRequest()).toBe(false)
  } finally {vi.unstubAllGlobals()}
})

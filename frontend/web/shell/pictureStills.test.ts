import {afterEach,expect,it,vi} from 'vitest'
import {cutTargets,readStills} from './pictureStills'

const file=new File(['private frame data'],'only-local.webm')
const row={at:-24000,trim:{from:6000,to:72000}}
const length=96000
afterEach(()=>{
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('maps signed project times to half-open source limits and skips duplicate sample addresses',()=>{
  expect(cutTargets(row,length,0)).toEqual([
    {label:'In',frame:6000},{label:'Split',frame:30000},{label:'Before out',frame:71999},
  ])
  expect(cutTargets(row,length,-24000)).toEqual(cutTargets(row,length))
  expect(cutTargets(row,length,42000)).toEqual(cutTargets(row,length))
  expect(cutTargets(row,length,41999)).toEqual([{label:'In',frame:6000},{label:'Split',frame:71999}])
  expect(cutTargets({at:0,trim:{from:2,to:3}},length,3)).toEqual([{label:'In',frame:2}])
  expect(()=>cutTargets(row,71999)).toThrow(/in and out/)
})

function decoder(){
  vi.stubGlobal('window',globalThis)
  const controller=new AbortController()
  const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:offline')
  const video={
    seeking:false,readyState:2,videoWidth:1280,videoHeight:720,duration:2,
    src:'',muted:false,defaultMuted:false,playsInline:false,preload:'',currentTime:0,
    removeAttribute:vi.fn(),load:vi.fn(),play:vi.fn(),
    onloadedmetadata:null as null|(()=>void),onseeked:null as null|(()=>void),
    onloadeddata:null as null|(()=>void),onerror:null as null|(()=>void),
  }
  const ctx={drawImage:vi.fn(),getImageData:vi.fn(()=>({width:240,height:135})),clearRect:vi.fn()}
  const canvas={width:0,height:0,getContext:()=>ctx}
  const createElement=vi.fn((tag:string)=>tag==='video'?video:canvas)
  vi.stubGlobal('document',{createElement})
  const go=()=>readStills(file,row,length,0,controller.signal)
  function closed(){
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:offline')
    expect(video.onloadedmetadata).toBeNull()
    expect(video.onseeked).toBeNull()
    expect(video.onerror).toBeNull()
    expect(video.removeAttribute).toHaveBeenCalledWith('src')
    expect(video.load).toHaveBeenCalledOnce()
    expect(video.play).not.toHaveBeenCalled()
  }
  return {go,controller,video,ctx,createElement,closed}
}

it('seeks in order on one muted detached decoder and disposes it on success',async()=>{
  const {go,video,ctx,createElement,closed}=decoder()
  const pending=go()
  expect(video).toMatchObject({muted:true,defaultMuted:true,playsInline:true,preload:'metadata'})
  video.onloadedmetadata!()
  expect(video.currentTime).toBe(.125)
  video.seeking=true
  video.onseeked!()
  expect(ctx.drawImage).not.toHaveBeenCalled()
  video.seeking=false
  video.onseeked!()
  expect(video.currentTime).toBe(.625)
  video.onseeked!()
  expect(video.currentTime).toBe(71999/48000)
  video.onseeked!()
  expect((await pending).map(still=>still.frame)).toEqual([6000,30000,71999])
  expect(ctx.getImageData).toHaveBeenCalledTimes(3)
  expect(ctx.getImageData).toHaveBeenLastCalledWith(0,0,240,135)
  expect(createElement.mock.calls).toEqual([['video'],['canvas']])
  closed()
})

it('retires an in-flight seek and ignores stale completions',async()=>{
  const {go,video,ctx,closed,controller}=decoder()
  const pending=go()
  video.onloadedmetadata!()
  const late=video.onseeked!
  controller.abort()
  late()
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
  closed()
  late()
  expect(ctx.drawImage).not.toHaveBeenCalled()
})

it('fails closed before image allocation on oversized local pictures',async()=>{
  const {go,video,createElement,closed}=decoder()
  const pending=go()
  video.videoWidth=5000
  video.onloadedmetadata!()
  await expect(pending).rejects.toThrow(/4K/)
  expect(createElement).toHaveBeenCalledOnce()
  closed()
})

it('times out a stalled decoder instead of retaining its local link',async()=>{
  vi.useFakeTimers()
  const {go,closed}=decoder()
  const pending=go()
  vi.advanceTimersByTime(12001)
  await expect(pending).rejects.toThrow(/timed out/)
  closed()
})

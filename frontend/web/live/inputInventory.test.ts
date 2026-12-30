import {afterEach,expect,it,vi} from 'vitest'
import {inputInventory,scanDevices} from './inputInventory'

afterEach(()=>vi.unstubAllGlobals())

const input=(deviceId:string,label:string)=>({deviceId,label,kind:'audioinput'})
const found=[input('desk','External input'),{kind:'audiooutput',deviceId:'phones',label:'Headphones'}]
function browser(){
  const track={stop:vi.fn(),getSettings:()=>({deviceId:'desk'})}
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]}
  const getUserMedia=vi.fn(async(_options:MediaStreamConstraints)=>stream)
  const enumerateDevices=vi.fn(async()=>found)
  vi.stubGlobal('navigator',{mediaDevices:{enumerateDevices,getUserMedia}})
  return {enumerateDevices,getUserMedia,track}
}

it.each([undefined,'desk','removed'])('lists named inputs and outputs with no microphone access, selection %s',async selected=>{
  const {getUserMedia,enumerateDevices}=browser()
  expect(await inputInventory(new AbortController().signal,selected)).toBe(found)
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(enumerateDevices).toHaveBeenCalledOnce()
})

it.each(['private','aliases','output only','empty','blocked','selected'])('requests permission only if a scan cannot identify a real input · %s',async reason=>{
  const {getUserMedia,enumerateDevices,track}=browser()
  if(reason==='blocked')enumerateDevices.mockRejectedValueOnce(new Error('Access required'))
  else enumerateDevices.mockResolvedValueOnce(reason==='empty'?[]:reason==='private'?[input('','')]:
    reason==='aliases'?[input('default','Default microphone'),input('communications','Default calls')]:
    reason==='output only'?[found[1]]:[input('desk','')])
  expect(await inputInventory(new AbortController().signal,reason==='selected'?'desk':'removed')).toBe(found)
  expect(getUserMedia).toHaveBeenCalledOnce()
  const audio=getUserMedia.mock.calls[0][0].audio as MediaTrackConstraints
  expect(audio.deviceId).toEqual(reason==='selected'?{exact:'desk'}:undefined)
  expect(track.stop).toHaveBeenCalledOnce()
})

it('does not request a microphone after cancellation of the passive scan',async()=>{
  const {getUserMedia,enumerateDevices}=browser()
  const ctrl=new AbortController()
  enumerateDevices.mockImplementationOnce(async()=>{ctrl.abort();return []})
  await expect(inputInventory(ctrl.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(getUserMedia).not.toHaveBeenCalled()
})

it.each(['cancelled','failed'])('releases the permission stream if the second scan is %s',async reason=>{
  const {track,enumerateDevices}=browser()
  const ctrl=new AbortController()
  enumerateDevices.mockResolvedValueOnce([]).mockImplementationOnce(async()=>{
    if(reason==='cancelled')ctrl.abort(Error('cancelled'))
    throw Error('failed')
  })
  await expect(inputInventory(ctrl.signal)).rejects.toThrow(reason)
  expect(track.stop).toHaveBeenCalledOnce()
})

it('releases the live grant if the second device list hangs',async()=>{
  vi.useFakeTimers()
  try{
    const {track,enumerateDevices}=browser()
    enumerateDevices.mockResolvedValueOnce([]).mockImplementationOnce(()=>new Promise(()=>{}))
    const result=expect(inputInventory(new AbortController().signal)).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(5000)
    await result
    expect(track.stop).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

it('does not start a permission request when the first scan times out or resolves late',async()=>{
  vi.useFakeTimers()
  try{
    const {getUserMedia,enumerateDevices}=browser()
    let finish!:(rows:typeof found)=>void
    enumerateDevices.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const pending=expect(inputInventory(new AbortController().signal,'desk')).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(5000)
    finish([])
    await pending
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(enumerateDevices).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

it.each(['timeout','cancel'])('can retry a hung output scan after %s without reopening inputs',async reason=>{
  vi.useFakeTimers()
  try{
    const {getUserMedia,enumerateDevices}=browser()
    let finish!:(rows:typeof found)=>void
    enumerateDevices.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const ctrl=new AbortController()
    const pending=expect(scanDevices(ctrl.signal,'Output')).rejects.toThrow(
      reason==='cancel'?/cancelled/:/Output discovery timed out/)
    if(reason==='cancel')ctrl.abort(Error('cancelled'))
    else await vi.advanceTimersByTimeAsync(5000)
    await pending
    expect(await scanDevices(new AbortController().signal,'Output')).toBe(found)
    finish([])
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

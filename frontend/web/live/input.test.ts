import { afterEach, expect, it, vi } from 'vitest'
import { assignPin,patchPins,InputUnavailable,watchRecordingSpace, availableFrames, keepAwake, microphone, releaseInput, deviceShift, readyForInput, resetShift, withShift } from './input'
import { punchWindow } from '../stream/range'

afterEach(() => vi.unstubAllGlobals())

it('stops late microphone access even after Stop has settled the transport', async () => {
  let allow!: (stream: unknown) => void
  const stop = vi.fn()
  vi.stubGlobal('navigator',{ mediaDevices: { getUserMedia: () => new Promise(resolve => {allow = resolve}) } })
  const signal = new AbortController()
  const pending = microphone(signal.signal)
  signal.abort()
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
  allow({getTracks:() => [{stop}]})
  await Promise.resolve()
  expect(stop).toHaveBeenCalledOnce()
})
it('releases a display lock that arrives after capture has stopped', async () => {
  const release = vi.fn(async () => {})
  vi.stubGlobal('navigator',{ wakeLock: { request: async () => ({release}) } })
  const signal = new AbortController()
  keepAwake(signal.signal)
  signal.abort()
  await Promise.resolve()
  expect(release).toHaveBeenCalledOnce()
})

it('rejects a suspended route and a track interrupted before connection', () => {
  const ctx = {state:'running'} as AudioContext
  const track = {readyState:'live',enabled:true,muted:false}
  const input = {getAudioTracks: () => [track]} as unknown as MediaStream
  expect(readyForInput(ctx,input)).toBe(true)
  track.muted = true
  expect(readyForInput(ctx,input)).toBe(false)
  track.muted = false
  track.readyState = 'ended'
  expect(readyForInput(ctx,input)).toBe(false)
  expect(readyForInput({state:'suspended'} as AudioContext)).toBe(false)
})
it('does not apply an unbound historical offset on reload or when preferences are unavailable', () => {
  const getItem = vi.fn(() => '500')
  vi.stubGlobal('localStorage',{getItem})
  expect(deviceShift({mode:'mono'})).toBe(0)
  expect(deviceShift()).toBe(0)
  expect(getItem).not.toHaveBeenCalled()
  vi.stubGlobal('localStorage',{getItem:()=>{ throw Error('denied') }})
  expect(deviceShift(withShift({mode:'mono'},27))).toBe(27)
})

it('protects punches from stale input offsets including a route change on the same device', () => {
  const source = withShift({device:'interface',mode:'right'}, 500)
  const punch = { from:24000, to:48000 }
  const window = (ms:number) => punchWindow(punch, ms * 48)
  expect(window(deviceShift(source))).toMatchObject({first:48000, stop:72000})
  expect(deviceShift({...source, device:'mic'})).toBe(0)
  expect(deviceShift({...source, device:undefined})).toBe(0)
  expect(deviceShift({...source, mode:'left'})).toBe(0)
  expect(deviceShift({...source, mode:'stereo'})).toBe(0)
  const reconnected = resetShift(source)
  expect(reconnected).toEqual({device:'interface',mode:'right'})
  expect(window(deviceShift(reconnected))).toMatchObject({first:punch.from, stop:punch.to})
  expect(deviceShift(withShift(source, 0))).toBe(0)
  expect(deviceShift(source)).toBe(500)
  for (const ms of [-1, 12.5, NaN, Infinity, 501]) {
    expect(() => withShift(source,ms)).toThrow()
    expect(deviceShift({...source, correction:{...source.correction!,ms}})).toBe(0)
  }
})

it('reserves space for the final copy and accounts for both channels', () => {
  expect(availableFrames(800,{mode:'stereo'},{quota:0,usage:0})).toBe(0)
  expect(availableFrames(800, {mode:'stereo'})).toBe(100)
  expect(availableFrames(800, {mode:'right'})).toBe(200)
  expect(availableFrames(800, {mode:'left'}, {quota:10,usage:9})).toBe(0)
  expect(availableFrames(800, {mode:'mono'}, {quota:4194304+500,usage:60})).toBeLessThanOrEqual(50)
})

it('rejects a missing channel instead of silently substituting a mono track', async () => {
  const stop = vi.fn()
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia: async () => ({
    getAudioTracks:()=>[{getSettings:()=>({channelCount:1})}], getTracks:()=>[{stop}],
  })}})
  await expect(microphone(new AbortController().signal,{mode:'stereo'})).rejects.toThrow(/two channels/)
  expect(stop).toHaveBeenCalledOnce()
})

it('requires the exact interface width, resets pin-specific delay and closes an incomplete stream',async()=>{
  const stop=vi.fn()
  const getUserMedia=vi.fn(async()=>({
    getAudioTracks:()=>[{getSettings:()=>({channelCount:4})}],getTracks:()=>[{stop}]
  }))
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}})
  const route=withShift({mode:'stereo',patch:{width:4,left:4,right:2}},100)
  expect(deviceShift(route)).toBe(100)
  expect(deviceShift({...route,patch:{width:4,left:2,right:4}})).toBe(0)
  expect(deviceShift({...route,patch:{width:6,left:4,right:2}})).toBe(0)
  const signal=new AbortController().signal
  await microphone(signal,route)
  expect(getUserMedia).toHaveBeenCalledWith({audio:expect.objectContaining({channelCount:{exact:4}})})
  expect(stop).not.toHaveBeenCalled()
  await expect(microphone(signal,{...route,patch:{width:8,left:8,right:1}})).rejects.toThrow(/8 channels/)
  expect(stop).toHaveBeenCalledOnce()
  for(const patch of [{width:9,left:1,right:2},{width:4,left:5,right:1},{width:4,left:2,right:2},{width:4,left:1.5,right:2}]){
    expect(()=>microphone(signal,{...route,patch})).toThrow(/different inputs/)
  }
  expect(getUserMedia).toHaveBeenCalledTimes(2)
})

it('accounts for every selected pin, invalidates changed maps and rejects duplicate and unsynchronized inputs',async()=>{
  const route=withShift({mode:'stereo',separate:true,patch:{width:8,left:4,right:1,extra:[6,5,7]}},23)
  expect(availableFrames(800,route)).toBe(40)
  expect(deviceShift(route)).toBe(23)
  expect(deviceShift({...route,patch:{...route.patch!,extra:[7,5,6]}})).toBe(0)
  expect(resetShift({...route,separate:undefined}).patch?.extra).toBeUndefined()
  const signal=new AbortController().signal
  const stop=vi.fn(),getUserMedia=vi.fn(async()=>({
    getAudioTracks:()=>[{},{}],getTracks:()=>[{stop},{stop}]
  }))
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}})
  for(const extra of [[4],[1,2],[2,2],[0],[9],[1.7]]){
    expect(()=>microphone(signal,{...route,patch:{...route.patch!,extra}})).toThrow(/only once/)
  }
  expect(getUserMedia).not.toHaveBeenCalled()
  await expect(microphone(signal,route)).rejects.toThrow(/one recording interface/)
  expect(stop).toHaveBeenCalledTimes(2)
})

it('keeps one in-flight estimate, ignores late results and accounts for the final multichannel copy',async()=>{
  vi.useFakeTimers()
  try {
    let reply!:(value:StorageEstimate)=>void
    const estimate=vi.fn(()=>new Promise<StorageEstimate>(resolve=>{reply=resolve}))
    vi.stubGlobal('window',{setInterval})
    vi.stubGlobal('navigator',{storage:{estimate}})
    const stop=vi.fn()
    const cancel=watchRecordingSpace(8,()=>48000,stop)
    await vi.advanceTimersByTimeAsync(4000)
    expect(estimate).toHaveBeenCalledOnce()
    cancel?.()
    reply({quota:1000000,usage:990000})
    await vi.advanceTimersByTimeAsync(2000)
    expect(stop).not.toHaveBeenCalled()
    watchRecordingSpace(8,()=>48000,stop)
    await vi.advanceTimersByTimeAsync(1000)
    reply({quota:10000000,usage:4000000})
    await vi.advanceTimersByTimeAsync(3000)
    expect(stop).toHaveBeenCalledOnce()
    expect(estimate).toHaveBeenCalledTimes(2)
  } finally {vi.useRealTimers()}
})

it('exchanges selected pins without dropping extra sources and invalidates a previous delay',()=>{
  const patch={width:8,left:6,right:2,extra:[5,3,4,7,8,1]}
  const expected=patchPins(patch)
  const input=withShift({mode:'stereo',separate:true,patch},19)
  for(let index=0;index<8;index++) for(const pin of expected) {
    const next=assignPin(patch,index,pin)
    const pins=patchPins(next)
    expect(pins[index]).toBe(pin)
    expect(pins[expected.indexOf(pin)]).toBe(expected[index])
    expect(new Set(pins)).toEqual(new Set(expected))
    expect(deviceShift({...input,patch:next})).toBe(expected[index]===pin?19:0)
  }
  expect(patchPins(patch)).toEqual(expected)
  expect(assignPin({width:4,left:3,right:1},1,4)).toEqual({width:4,left:3,right:4})
  expect(()=>assignPin(patch,8,2)).toThrow()
  expect(()=>assignPin(patch,2,9)).toThrow()
})

it('offers optional confirmed browser processing off, never treating absent or enabled settings as off',async()=>{
  const signal=new AbortController().signal
  const mode={mode:'mono',requireUnprocessed:true} as const
  const stop=vi.fn()
  const settings:MediaTrackSettings={autoGainControl:false,echoCancellation:false,noiseSuppression:false}
  const supported={autoGainControl:true,echoCancellation:true,noiseSuppression:true}
  const getUserMedia=vi.fn(async()=>({
    getAudioTracks:()=>[{getSettings:()=>settings}],getTracks:()=>[{stop}]
  }))
  vi.stubGlobal('navigator',{mediaDevices:{getSupportedConstraints:()=>supported,getUserMedia}})
  await microphone(signal,mode)
  const off={exact:false}
  expect(getUserMedia).toHaveBeenCalledWith({audio:expect.objectContaining({
    autoGainControl:off,echoCancellation:off,noiseSuppression:off,
  })})
  for(const key of ['autoGainControl','echoCancellation','noiseSuppression'] as const) {
    settings[key]=true
    await expect(microphone(signal,mode)).rejects.toBeInstanceOf(InputUnavailable)
    delete settings[key]
    await expect(microphone(signal,mode)).rejects.toThrow(/cannot confirm|could not confirm/)
    settings[key]=false
  }
  expect(stop).toHaveBeenCalledTimes(6)
  supported.echoCancellation=false
  expect(()=>microphone(signal,mode)).toThrow(/processing/)
  expect(getUserMedia).toHaveBeenCalledTimes(7)
  settings.echoCancellation=true
  await microphone(signal,{mode:'mono'})
  expect(getUserMedia).toHaveBeenLastCalledWith({audio:expect.objectContaining({
    autoGainControl:false,echoCancellation:false,noiseSuppression:false,
  })})
  expect(deviceShift({...withShift(mode,31),requireUnprocessed:undefined})).toBe(0)
})

it.each(['removed','replaced','retained'])('releases the approved input after a pre-lease abort when it is %s',async change=>{
  const make=()=>{
    const track={readyState:'live',getSettings:()=>({channelCount:1}),stop:vi.fn(()=>{track.readyState='ended'})}
    return track
  }
  const approved=make(),replacement=make()
  let tracks=[approved]
  const stream={getAudioTracks:()=>tracks,getTracks:()=>tracks}
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>stream}})
  const ctrl=new AbortController()
  const pending=microphone(ctrl.signal)
  // Permission has been processed but the caller has not resumed. No lease
  // can have been installed on the approved track at this point.
  await Promise.resolve()
  tracks=change==='removed'?[]:change==='replaced'?[replacement]:[approved]
  ctrl.abort()
  const granted=await pending
  expect(()=>ctrl.signal.throwIfAborted()).toThrow()
  releaseInput(granted)
  releaseInput(granted)
  expect(approved.stop).toHaveBeenCalledOnce()
  expect(replacement.stop).toHaveBeenCalledTimes(change==='replaced'?1:0)
})

it('identifies a rejected interface width without retrying on a different input',async()=>{
  const getUserMedia=vi.fn().mockRejectedValue({name:'OverconstrainedError',constraint:'channelCount'})
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}})
  await expect(microphone(new AbortController().signal,{
    mode:'stereo',device:'usb',patch:{width:8,left:1,right:2},
  })).rejects.toThrow(/8 channels.*Interface channel count/)
  expect(getUserMedia).toHaveBeenCalledOnce()
  expect(getUserMedia.mock.calls[0][0].audio).toMatchObject({deviceId:{exact:'usb'},channelCount:{exact:8}})
})

it('stops once when storage stops responding during a take and releases the polling timer',async()=>{
  vi.useFakeTimers()
  try {
    let reply!:(value:StorageEstimate)=>void
    const estimate=vi.fn(()=>new Promise<StorageEstimate>(resolve=>{reply=resolve}))
    vi.stubGlobal('window',{setInterval})
    vi.stubGlobal('navigator',{storage:{estimate}})
    const stop=vi.fn()
    watchRecordingSpace(2,()=>48000,stop)
    await vi.advanceTimersByTimeAsync(5999)
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(stop).toHaveBeenCalledWith(expect.stringContaining('Storage check timed out'))
    reply({quota:0,usage:0})
    await vi.advanceTimersByTimeAsync(6000)
    expect(stop).toHaveBeenCalledOnce()
    expect(estimate).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {vi.useRealTimers()}
})

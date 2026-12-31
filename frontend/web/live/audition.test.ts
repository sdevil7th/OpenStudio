import { afterEach, expect, it, vi } from 'vitest'
import { audition, passageLimit, passageWindow, renderMonitor } from './audition'
import { InputMonitor } from './monitor'
import { OutputUnavailable } from './output'
import { vocalDelay } from './vocal'

const setup={db:-12,lowCut:true,compress:true}
const signal=new AbortController().signal

it('previews one bounded interval from the original clip source, keeping its trim',()=>{
  const clip={id:'a',asset:'asset',name:'Take',offset:120,start:2400,length:240000}
  const passage={clip,cursor:2401,source:[new Float32Array(240120)]}
  expect(passageWindow(passage)).toEqual({offset:121,count:passageLimit})
  expect(passageWindow({...passage,cursor:242399})).toEqual({offset:240119,count:1})
  expect(passageWindow({...passage,cursor:242400})).toEqual({offset:120,count:passageLimit})
})

it('auditions an identical passage without overwriting the source or crossing channels',async()=>{
  const src=[new Float32Array(12423).fill(.2),new Float32Array(12423)]
  const before=structuredClone(src)
  const dry=await renderMonitor(src,{...setup,lowCut:false,compress:false},signal)
  const wet=await renderMonitor(src,setup,signal)
  expect(dry[0][1000]).toBeCloseTo(.2*10**(-12/20))
  expect(wet[0][1000]).toBeLessThan(1e-4)
  expect(wet[1].every(v=>!v)).toBe(true)
  expect(wet[0].length).toBe(12423)
  expect(wet[0].at(-1)).toBe(0)
  expect(src).toEqual(before)
  await expect(renderMonitor([new Float32Array(passageLimit+1)],setup,signal)).rejects.toThrow()
  await expect(renderMonitor(src,setup,AbortSignal.abort())).rejects.toThrow()
})

it('crossfades the live monitor while keeping the high-pass state and dry input unchanged',()=>{
  const monitor=new InputMonitor(setup)
  const src=new Float32Array(1024).fill(.125)
  const play=()=>{
    const out=new Float32Array(1024)
    expect(monitor.mix(src,out,undefined,1024)).toBe(true)
    return out
  }
  const first=play()
  monitor.bypass(true)
  const dry=play()
  monitor.bypass(false)
  const fx=play()
  expect(first.at(-1)).toBeCloseTo(0,5)
  expect(dry[0]).toBeCloseTo(first[1023],3)
  expect(dry[512]).toBeCloseTo(.125*10**(-12/20),6)
  expect(fx[0]).toBeCloseTo(dry[1023],3)
  expect(fx[512]).toBeCloseTo(0,5)
  expect(src.every(v=>v===.125)).toBe(true)
})

afterEach(()=>vi.unstubAllGlobals())
it('closes a preview cancelled while the output route is still settling',async()=>{
  let resume!:()=>void
  const close=vi.fn(async()=>{})
  const start=vi.fn()
  vi.stubGlobal('AudioContext',class extends EventTarget {
    state='suspended'
    close=close
    resume=()=>new Promise<void>(resolve=>{resume=resolve})
    createBufferSource=start
  })
  const clip={id:'a',asset:'asset',name:'Take',offset:0,start:0,length:1000}
  const ctrl=new AbortController()
  const pending=audition({clip,cursor:0,source:[new Float32Array(1000)]},false,setup,ctrl.signal)
  ctrl.abort()
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
  resume()
  await Promise.resolve()
  expect(close).toHaveBeenCalledOnce()
  expect(start).not.toHaveBeenCalled()
})

it('keeps live dry, tuned and both 10 ms bypass transitions on the same vocal timeline',()=>{
  const tuning={amount:1,scale:'chromatic',root:0}
  const gain=10**(-12/20)
  const dry=new InputMonitor({db:-12,tuning,compress:false,lowCut:false,dry:true})
  const wet=new InputMonitor({db:-12,tuning,compress:false,lowCut:false})
  const heard=new InputMonitor({db:-12,tuning,compress:false,lowCut:false})
  const voice=Float32Array.from({length:128*96},(_,n)=>.4*Math.sin(n*2*Math.PI*432/48000))
  const original=voice.slice()
  let difference=0,maxError=0,blend=1
  for(let start=0;start<voice.length;start+=128) {
    const bypass=start>=4096 && start<8192
    heard.bypass(bypass)
    const render=(processor:InputMonitor)=>{
      const left=new Float32Array(128),right=new Float32Array(128)
      expect(processor.mix(voice.subarray(start,start+128),left,right,128)).toBe(true)
      expect(right.every((value,index)=>value===left[index])).toBe(true)
      return left
    }
    const a=render(dry),b=render(wet),out=render(heard)
    for(let i=0;i<128;i++){
      blend=Math.max(0,Math.min(1,blend+(bypass?-1:1)/480))
      const aligned=(voice[start+i-vocalDelay]??0)*gain
      maxError=Math.max(maxError,Math.abs(a[i]-aligned),Math.abs(out[i]-(aligned+blend*(b[i]-aligned))))
      difference+=Math.abs(b[i]-aligned)
    }
  }
  expect(difference).toBeGreaterThan(1)
  expect(maxError).toBeLessThan(1e-6)
  expect(voice).toEqual(original)
})

it('emits each pulse once at the same live offset across vocal FX switches',()=>{
  const monitor=new InputMonitor({db:-10,tuning:{scale:'chromatic',root:0,amount:1},compress:false,lowCut:false})
  const input=new Float32Array(4096)
  const pulses=[0,301,802,1700,2777]
  for(const i of pulses)input[i]=.25
  const out=new Float32Array(input.length)
  for(let at=0;at<input.length;at+=128){
    if(at===768 || at===2304) monitor.bypass(at===768)
    expect(monitor.mix(input.subarray(at,at+128),out.subarray(at,at+128),undefined,128)).toBe(true)
  }
  expect(Array.from(out.keys()).filter(i=>out[i]!==0)).toEqual(pulses.map(i=>i+vocalDelay))
})

it('compares the same selected passage across vocal latency, including a short tail and a sub-quantum selection',async()=>{
  for(const count of [103,767,768,769,12423]){
    const input=new Float32Array(count)
    for(const i of [1,26,count-48,count-2])input[i]=.25
    const original=input.slice()
    const dry={db:-12,lowCut:false,compress:false}
    const tuning={amount:1,root:0,scale:'chromatic',mix:0}
    const [reference]=await renderMonitor([input],dry,signal,'passage')
    const [result]=await renderMonitor([input],{...dry,tuning},signal,'passage')
    expect(result).toHaveLength(count)
    expect(result.every((sample,index)=>Math.abs(sample-reference[index])<1e-6)).toBe(true)
    for(const i of [1,26,count-48,count-2])expect(result[i]).toBeGreaterThan(0)
    expect(input).toEqual(original)
  }
})

it('retires a tuned preview on silent output drift, including drift at the last sample',async()=>{
  vi.useFakeTimers()
  vi.stubGlobal('document',{hidden:false})
  try{
    for(const terminal of [false,true]){
      let sink=''
      const close=vi.fn(async()=>{})
      const source={buffer:undefined,start:vi.fn(),connect:vi.fn(),disconnect:vi.fn(),onended:()=>{}}
      vi.stubGlobal('AudioContext',class extends EventTarget {
        state='running'
        sampleRate=48000
        get sinkId(){return sink}
        close=close
        createBuffer(){return {getChannelData:()=>new Float32Array(4096)}}
        createBufferSource(){return source}
      })
      const clip={id:'a',asset:'asset',name:'Voice',offset:0,start:0,length:4096}
      const ctrl=new AbortController()
      const recording=new Float32Array(4096).fill(.04)
      const attempt=audition({clip,cursor:0,source:[recording]},false,
        {...setup,tuning:{amount:.65,root:0,scale:'major'}},ctrl.signal).catch(reason=>reason)
      await vi.advanceTimersByTimeAsync(0)
      expect(source.start).toHaveBeenCalledOnce()
      sink='fallback'
      if(terminal)source.onended()
      else await vi.advanceTimersByTimeAsync(101)
      expect(await attempt).toBeInstanceOf(OutputUnavailable)
      expect(close).toHaveBeenCalledOnce()
      expect(source.disconnect).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    }
  }finally{
    vi.useRealTimers()
  }
})

it('releases a cancelled passage before a stalled disk read settles and never starts it later',async()=>{
  vi.useFakeTimers()
  try{
    vi.stubGlobal('document',{hidden:false})
    const close=vi.fn(async()=>{}), play=vi.fn()
    vi.stubGlobal('AudioContext',class extends EventTarget {
      state='running'
      sampleRate=48000
      close=close
      createBufferSource=play
    })
    const plane=new Blob([new ArrayBuffer(4096)])
    let resolveRead!:(bytes:ArrayBuffer)=>void
    const pending=new Promise<ArrayBuffer>(resolve=>{resolveRead=resolve})
    const part=plane.slice()
    const read=vi.spyOn(part,'arrayBuffer').mockReturnValue(pending)
    vi.spyOn(plane,'slice').mockReturnValue(part)
    const clip={id:'a',asset:'asset',name:'Voice',offset:0,start:0,length:1024}
    const ctrl=new AbortController()
    const result=vi.fn()
    const attempt=audition({clip,cursor:0,source:{kind:'pcm-f32',frames:1024,planes:[plane]}},
      false,setup,ctrl.signal).catch(result)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledOnce()
    ctrl.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(result).toHaveBeenCalledWith(ctrl.signal.reason)
    resolveRead(new ArrayBuffer(4096))
    await attempt
    expect(close).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
  }finally{vi.useRealTimers()}
})

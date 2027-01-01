import {it,expect,vi} from 'vitest'
import {discover} from './ports'
import {Performance} from './transport'
import {addTake,blank} from '../session'

it('keeps transport exclusive, retracts future messages without clear and retires a delayed open',async()=>{
  vi.useFakeTimers()
  const first=new AbortController(),second=new AbortController(),last=new AbortController()
  const port=Object.assign(new EventTarget(),{state:'connected',name:'controller',send:vi.fn(),
    open:vi.fn(async()=>{}),close:vi.fn(async()=>{})})
  const requestMIDIAccess=vi.fn(async()=>({outputs:new Map([['id',port]])}))
  vi.stubGlobal('navigator',{requestMIDIAccess})
  try{
    const [device]=await discover(first.signal)
    const lost=vi.fn()
    const connection=await device.connect(first.signal,lost)
    expect(await discover(second.signal,true)).toEqual([])
    await expect(device.connect(second.signal,lost)).rejects.toThrow(/in use/)
    expect(requestMIDIAccess).toHaveBeenCalledTimes(2)
    connection.send([144,58,88],performance.now()+40)
    connection.clear()
    vi.advanceTimersByTime(60)
    expect(port.send).not.toHaveBeenCalled()
    connection.send([144,58,88],performance.now()+20)
    vi.advanceTimersByTime(20)
    expect(port.send).toHaveBeenCalledExactlyOnceWith([144,58,88])
    first.abort()
    expect(port.close).toHaveBeenCalledOnce()
    let finish!:()=>void
    port.open.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve}))
    const [other]=await discover(second.signal,true)
    const waiting=other.connect(second.signal,lost)
    second.abort()
    await expect(waiting).rejects.toThrow()
    const [reused]=await discover(last.signal)
    await reused.connect(last.signal,lost)
    finish()
    await Promise.resolve()
    expect(port.close).toHaveBeenCalledTimes(2)
    port.state='disconnected'
    port.dispatchEvent(new Event('statechange'))
    expect(port.close).toHaveBeenCalledTimes(3)
    expect(lost).toHaveBeenCalledOnce()
  }finally{
    first.abort();second.abort();last.abort()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

function hardware() {
  const open=vi.fn(async()=>{}),close=vi.fn(async()=>{})
  const port=Object.assign(new EventTarget(),{id:'keys',state:'connected',connection:'open',name:'Keys',
    send:vi.fn(),clear:vi.fn(),open,close})
  const alternate=Object.assign(new EventTarget(),{id:port.id,state:'connected',name:'Replacement',
    send:vi.fn(),clear:vi.fn(),open:vi.fn(async()=>{}),close:vi.fn(async()=>{})})
  const outputs=new Map<string,typeof port|typeof alternate>([[port.id,port]])
  const access=Object.assign(new EventTarget(),{outputs})
  vi.stubGlobal('navigator',{requestMIDIAccess:async()=>access})
  const owner=new AbortController()
  const dispose=()=>{owner.abort();vi.unstubAllGlobals();vi.useRealTimers()}
  const swap=()=>outputs.set(port.id,alternate)
  return {port,alternate,access,swap,signal:owner.signal,lost:vi.fn(),dispose}
}

it('retires exactly the original output on same-ID replacement without a port event',async()=>{
  vi.useFakeTimers()
  const {port,alternate,access,swap,signal,lost,dispose}=hardware()
  try{
    const [chosen]=await discover(signal)
    const writer=await chosen.connect(signal,lost)
    writer.send([144,60,72],performance.now()+50)
    access.dispatchEvent(new Event('statechange'))
    expect(lost).not.toHaveBeenCalled()
    swap()
    access.dispatchEvent(new Event('statechange'))
    expect(lost).toHaveBeenCalledOnce()
    expect(port.clear).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalledOnce()
    expect(port.clear.mock.invocationCallOrder[0]).toBeLessThan(port.close.mock.invocationCallOrder[0])
    expect(alternate.open).not.toHaveBeenCalled()
    await expect(chosen.connect(signal,lost)).rejects.toThrow(/Reconnect/)
    const [replacement]=await discover(signal)
    const next=await replacement.connect(signal,lost)
    expect(()=>writer.clear()).toThrow(/unavailable/)
    expect(()=>writer.send([144,60,70])).toThrow(/unavailable/)
    writer.close()
    next.send([144,61,60])
    expect(alternate.send).toHaveBeenCalledExactlyOnceWith([144,61,60],undefined)
    expect(alternate.clear).not.toHaveBeenCalled()
    expect(alternate.close).not.toHaveBeenCalled()
    expect(lost).toHaveBeenCalledOnce()
  }finally{dispose()}
})

it('refuses silent replacement before open, before immediate send and before locally queued dispatch',async()=>{
  for(const stage of ['opening','immediate','delayed'] as const){
    vi.useFakeTimers()
    const {port,alternate,swap,signal,lost,dispose}=hardware()
    try{
      if(stage==='delayed')Reflect.deleteProperty(port,'clear')
      const [choice]=await discover(signal)
      if(stage==='opening'){
        swap()
        await expect(choice.connect(signal,lost)).rejects.toThrow(/Reconnect/)
        expect(port.open).not.toHaveBeenCalled()
      }else{
        const writer=await choice.connect(signal,lost)
        if(stage==='immediate'){
          swap()
          expect(()=>writer.send([144,64,90])).toThrow(/unavailable/)
        }else{
          writer.send([144,64,90],performance.now()+20)
          swap()
          vi.advanceTimersByTime(25)
        }
        expect(lost).toHaveBeenCalledOnce()
      }
      expect(port.send).not.toHaveBeenCalled()
      expect(alternate.send).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }finally{dispose()}
  }
})

it('times out a pending open and protects a reused port from its late completion even on the same signal',async()=>{
  vi.useFakeTimers()
  const {port,signal,lost,dispose}=hardware()
  try{
    let complete!:()=>void
    port.open.mockImplementationOnce(()=>new Promise<void>(resolve=>{complete=resolve}))
    const [chosen]=await discover(signal)
    const first=expect(chosen.connect(signal,lost)).rejects.toThrow(/did not open/)
    await vi.advanceTimersByTimeAsync(12001)
    await first
    expect(port.close).toHaveBeenCalledOnce()
    const next=await chosen.connect(signal,lost)
    complete()
    await Promise.resolve()
    next.send([144,60,99])
    expect(port.send).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalledOnce()
    expect(lost).not.toHaveBeenCalled()
    port.connection='pending'
    port.dispatchEvent(new Event('statechange'))
    expect(lost).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  }finally{dispose()}
})

// Fake the interval between a blocked event loop reaching a deadline and
// the corresponding JS timer being dispatched. No real MIDI or audio I/O.
it.each(['stop','mute','panic','released','unplayed'])('releases only delivered timer-backed keys on %s',async stage=>{
  vi.useFakeTimers()
  const {port,signal,lost,dispose}=hardware()
  const late=stage!=='released'&&stage!=='unplayed'
  try{
    Reflect.deleteProperty(port,'clear')
    const [choice]=await discover(signal)
    const out=await choice.connect(signal,lost)
    const doc=addTake(blank(),'source','Lane',0,96000)
    const [track]=doc.tracks
    const expression=stage==='panic'
    const note={step:0,pitch:60,length:2,velocity:87}
    track.clips[0].pattern={version:1,voice:'keys',bars:1,tempo:120,controls:[{lane:'modulation',value:73,step:0}],
      notes:expression?[note,{...note,pitch:63}]:[note]}
    const assignment={channel:4,transpose:0,program:0,externalOnly:false,
      ...(expression&&{zone:'lower' as const,members:2})}
    const interrupt=vi.fn()
    const run=new Performance({port:out,tracks:new Map([[track.id,assignment]]),offset:0,clock:'off'},doc,
      0,stage==='mute'?96000:2400,undefined,interrupt)
    run.arm({currentTime:0} as AudioContext,stage==='unplayed'?960:0)
    const notes=(kind:number)=>port.send.mock.calls.map(([data])=>data).filter(bytes=>bytes[0]>>4===kind)
    if(stage==='mute')vi.advanceTimersByTime(205) // Off at 250 ms, already queued locally.
    if(stage==='released')vi.advanceTimersByTime(70)
    if(late){
      expect(notes(8)).toHaveLength(0)
      vi.spyOn(performance,'now').mockReturnValue(stage==='mute'?258:56)
    }
    if(stage==='mute'){
      track.muted=true
      run.update(doc)
      expect(notes(8)).toEqual([[131,60,0]])
    }
    expect(run.finish(stage==='panic')).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(notes(9)).toHaveLength(stage==='unplayed'?0:expression?2:1)
    expect(notes(11).filter(bytes=>bytes[1]===1)).toEqual(stage==='unplayed'?[]:
      [[expression?176:179,1,73],[expression?176:179,1,0]])
    expect(notes(8)).toEqual(stage==='unplayed'?[]:expression?[[129,60,0],[130,63,0]]:[[131,60,0]])
    expect(interrupt).not.toHaveBeenCalled()
    expect(lost).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.restoreAllMocks();dispose()}
})

it.each(['abort','replacement','late-error'])('retires timer-held notes only on their original live writer for %s',async stage=>{
  vi.useFakeTimers()
  const {port,alternate,signal,lost,dispose,swap,access}=hardware()
  try{
    Reflect.deleteProperty(port,'clear')
    const [choice]=await discover(signal)
    const out=await choice.connect(signal,lost)
    out.send([148,64,81],performance.now()+8)
    out.send([148,65,82],performance.now()+25)
    vi.advanceTimersByTime(9)
    expect(port.send).toHaveBeenCalledExactlyOnceWith([148,64,81])
    if(stage==='replacement'){
      swap()
      access.dispatchEvent(new Event('statechange'))
    }else if(stage==='late-error'){
      vi.spyOn(performance,'now').mockReturnValue(150)
      vi.advanceTimersByTime(50)
    }else out.close()
    expect(out.heldNotes?.size).toBe(0)
    expect(port.close).toHaveBeenCalledOnce()
    expect(lost).toHaveBeenCalledTimes(stage==='abort'?0:1)
    vi.advanceTimersByTime(100)
    if(stage==='replacement')expect(port.send).toHaveBeenCalledOnce()
    else{
      expect(port.send.mock.calls).toEqual([[[148,64,81]],[[132,64,0]]])
      expect(port.send.mock.invocationCallOrder[1]).toBeLessThan(port.close.mock.invocationCallOrder[0])
    }
    expect(alternate.send).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.restoreAllMocks();dispose()}
})

it.each(['pending','replacement'])('detects a silent output %s during a sustained note without waiting for the next message',async reason=>{
  vi.useFakeTimers()
  const {port,alternate,swap,signal,dispose}=hardware()
  try{
    const [choice]=await discover(signal)
    const lost=vi.fn(()=>run.finish(true))
    const out=await choice.connect(signal,lost)
    const doc=addTake(blank(),'source','Lane',0,96000)
    const [track]=doc.tracks
    track.clips[0].pattern={version:1,voice:'keys',bars:1,tempo:120,
      notes:[{step:0,pitch:60,length:12,velocity:87}]}
    const assignment={channel:4,transpose:0,program:0,externalOnly:false}
    const run:Performance=new Performance({port:out,tracks:new Map([[track.id,assignment]]),offset:0,clock:'off'},
      doc,0,96000,undefined,vi.fn())
    run.arm({currentTime:0} as AudioContext,0)
    vi.advanceTimersByTime(50)
    expect(port.send.mock.calls.some(([bytes])=>bytes[0]===147)).toBe(true)
    const sent=port.send.mock.calls.length
    if(reason==='pending')port.connection='pending'
    else swap()
    vi.advanceTimersByTime(300)
    expect(lost).toHaveBeenCalledOnce()
    expect(port.send).toHaveBeenCalledTimes(sent)
    expect(alternate.send).not.toHaveBeenCalled()
    expect(port.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  }finally{dispose()}
})

it('retires held Web MIDI discovery on timeout or abort and ignores a stale reply after suspension',async()=>{
  vi.useFakeTimers()
  const grant={outputs:new Map()}
  const requestMIDIAccess=vi.fn().mockImplementationOnce(()=>new Promise(()=>{}))
    .mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValue(grant)
  vi.stubGlobal('navigator',{requestMIDIAccess})
  try {
    const controller=new AbortController()
    const expired=expect(discover(controller.signal)).rejects.toThrow(/discovery timed out/)
    await vi.advanceTimersByTimeAsync(12000)
    await expired
    expect(vi.getTimerCount()).toBe(0)
    const cancelled=discover(controller.signal,true)
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({name:'AbortError'})
    expect(vi.getTimerCount()).toBe(0)
    const fresh=new AbortController()
    const delayed=discover(fresh.signal)
    vi.setSystemTime(Date.now()+13000)
    await expect(delayed).rejects.toThrow(/discovery timed out/)
    expect(await discover(fresh.signal)).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

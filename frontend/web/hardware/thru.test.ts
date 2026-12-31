import { expect,it,vi } from 'vitest'
import { UsbPort } from '../instruments/androidMidi'
import { Thru, initialPatch, openThru } from './thru'

function output() {
  const sent:number[][]=[]
  const port={name:'Receiver',send:(b:number[])=>{sent.push(b)},clear:vi.fn(),close:vi.fn()}
  return {sent,port}
}

it('filters by source, channel and key, tracks sustain and resets only its assigned channel',()=>{
  const {sent,port}=output()
  const route=new Thru({...initialPatch,input:2,output:5,transpose:-12,low:24},port)
  const send=(...bytes:number[])=>route.receive(Uint8Array.from(bytes),0)
  send(144,64,90);send(145,23,90);send(177,7,100);send(193,1);send(248);send(240,0,247)
  expect(sent).toEqual([])
  send(145,60,90);send(177,64,127);send(145,60,0)
  expect(sent).toEqual([[148,48,90]])
  send(145,60,99);send(129,60,0);send(177,64,0)
  send(209,4);send(225,0,64);send(177,11,80);send(177,74,72)
  expect(sent.slice(1)).toEqual([[132,48,0],[148,48,99],[132,48,0],[212,4],[228,0,64],[180,11,80],[180,74,72]])
  send(145,64,80)
  expect(route.stop()).toBe(true)
  send(145,60,99)
  route.stop()
  expect(port.clear).toHaveBeenCalledOnce()
  expect(sent).toContainEqual([132,52,0])
  expect(sent.at(-1)).toEqual([180,74,64])
  expect(sent.every(b=>(b[0]&15)===4)).toBe(true)
})

it.each([true,false])('routes only depressed transposed touches with expression=%s',expression=>{
  const {sent,port}=output()
  const route=new Thru({...initialPatch,input:2,output:5,transpose:-12,low:24,expression},port)
  const send=(...bytes:number[])=>route.receive(Uint8Array.from(bytes),0)
  send(161,60,80);send(145,60,91);send(161,23,78);send(160,60,30)
  send(161,60,90);send(161,60,0);send(177,64,127);send(129,60,0);send(161,60,101)
  expect(sent).toEqual([[148,48,91],...(expression?[[164,48,90],[164,48,0]]:[])])
  expect(route.stop()).toBe(true)
})

it('rejects a feedback route, denies invalid patches and bounds floods',async()=>{
  const {sent,port}=output()
  expect(()=>new Thru({...initialPatch,low:91,high:24},port)).toThrow()
  const route=new Thru({...initialPatch,expression:false},port)
  route.receive(Uint8Array.of(224,99,80),0)
  expect(sent).toEqual([])
  expect(()=>{for(let i=0;i<260;i++) route.receive(Uint8Array.of(144,50,99),10)}).toThrow(/feedback/)
  const endpoint={name:'Keys · Port 1',connect:vi.fn()}
  await expect(openThru(Object.assign(new EventTarget(),{inputs:new Map()}),{name:'Keys · Port 2'} as MIDIInput,endpoint,initialPatch,new AbortController(),vi.fn())).rejects.toThrow(/separate/)
  expect(endpoint.connect).not.toHaveBeenCalled()
})

function setup(){
  const {sent,port}=output()
  const closed=vi.fn(async()=>{})
  const empty=async()=>{}
  const open=vi.fn(empty)
  const input=Object.assign(new UsbPort('key','Keyboard',open,closed,()=>{}),{connection:'open'})
  const replacement=new UsbPort(input.id,input.name,vi.fn(empty),closed,()=>{})
  const access=Object.assign(new EventTarget(),{inputs:new Map<string,UsbPort>([[input.id,input]])})
  const owner=new AbortController(),retry=new AbortController(),lost=vi.fn()
  const release=vi.fn()
  const receiver={name:'Receiver',connect:vi.fn(async(writer:AbortSignal)=>{
    writer.addEventListener('abort',()=>release(sent.length),{once:true})
    return port
  })}
  const send=(source:UsbPort,...bytes:number[])=>source.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.from(bytes)}))
  const start=(source:UsbPort=input,token=owner)=>openThru(access,source,receiver,initialPatch,token,lost)
  return {sent,port,input,replacement,open,closed,access,owner,retry,lost,receiver,release,send,start}
}

it.each(['statechange','message','heartbeat','pending'])('silences a sustained thru key on stale input via %s without handing the route to a replacement',async stage=>{
  vi.useFakeTimers()
  const {sent,port,input,replacement,access,owner,retry,lost,release,send,start}=setup()
  try{
    await start()
    access.inputs.set('other',new UsbPort('other','Other',async()=>{},async()=>{},()=>{}))
    access.dispatchEvent(new Event('statechange'))
    send(input,144,62,81);send(input,176,64,127);send(input,128,62,0)
    expect(sent).toEqual([[144,62,81]])
    if(stage==='pending') input.connection='pending'
    else access.inputs.set(input.id,replacement)
    if(stage==='statechange'||stage==='pending') access.dispatchEvent(new Event('statechange'))
    if(stage==='message') send(input,144,65,81)
    if(stage==='heartbeat') vi.advanceTimersByTime(200)
    expect(owner.signal.aborted).toBe(true)
    expect(lost).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('disconnected or replaced'))
    expect(port.clear).toHaveBeenCalledOnce()
    expect(sent.slice(0,2)).toEqual([[144,62,81],[128,62,0]])
    expect(sent).toContainEqual([176,120,0])
    expect(release).toHaveBeenCalledExactlyOnceWith(sent.length)
    expect(vi.getTimerCount()).toBe(0)
    const count=sent.length
    send(input,144,64,90);send(replacement,144,65,90)
    expect(sent).toHaveLength(count)
    access.inputs.set(input.id,replacement)
    await start(replacement,retry)
    send(replacement,144,66,90)
    expect(sent.at(-1)).toEqual([144,66,90])
    send(input,144,70,90)
    expect(sent).toHaveLength(count+1)
  }finally{owner.abort();retry.abort();vi.useRealTimers()}
})

it('refuses a stale thru selection before connecting the destination',async()=>{
  const {access,input,replacement,receiver,sent,start}=setup()
  access.inputs.set(input.id,replacement)
  await expect(start()).rejects.toThrow(/Find the devices/)
  expect(receiver.connect).not.toHaveBeenCalled()
  expect(sent).toHaveLength(0)
})

it.each(['replacement','timeout'])('retires a pending input on %s without writing to the destination or closing the next session',async stage=>{
  vi.useFakeTimers()
  const {access,input,replacement,owner,retry,release,sent,start,open,closed,send}=setup()
  let complete!:()=>void
  open.mockImplementationOnce(()=>new Promise<void>(yes=>{complete=yes}))
  try{
    const opening=expect(start()).rejects.toThrow(stage==='replacement'?/disconnected or replaced/:/Thru input did not open/)
    await vi.advanceTimersByTimeAsync(1)
    expect(open).toHaveBeenCalledOnce()
    if(stage==='replacement'){
      access.inputs.set(input.id,replacement)
      access.dispatchEvent(new Event('statechange'))
    }else await vi.advanceTimersByTimeAsync(12000)
    await opening
    expect(release).toHaveBeenCalledExactlyOnceWith(0)
    expect(sent).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
    access.inputs.set(input.id,input)
    await start(input,retry)
    complete()
    await vi.advanceTimersByTimeAsync(1)
    expect(closed).not.toHaveBeenCalled()
    send(input,144,50,91)
    expect(sent).toEqual([[144,50,91]])
  }finally{owner.abort();retry.abort();vi.useRealTimers()}
})

it.each([true,false])('releases only sustained notes on Reset All Controllers with expression %s',expression=>{
  const {sent,port}=output()
  const route=new Thru({...initialPatch,input:3,output:16,expression},port)
  const send=(...bytes:number[])=>route.receive(Uint8Array.from(bytes),0)
  send(146,60,90);send(178,64,127);send(130,60,0);send(146,62,90)
  send(177,121,0)
  expect(sent).toEqual([[159,60,90],[159,62,90]])
  send(178,121,0)
  expect(sent.slice(2)).toEqual([[143,60,0],...(expression?[[239,0,64],[191,11,127],[223,0],[191,74,64]]:[])])
  send(130,62,0)
  expect(sent.at(-1)).toEqual([143,62,0])
  expect(port.clear).not.toHaveBeenCalled()
})

it('retires only the thru route on input System Reset without resetting the whole destination',async()=>{
  const {sent,input,owner,lost,release,send,start}=setup()
  try{
    await start()
    send(input,144,62,81);send(input,176,64,127);send(input,128,62,0)
    send(input,255);send(input,144,63,80)
    expect(lost).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/system reset/i))
    expect(sent.slice(0,2)).toEqual([[144,62,81],[128,62,0]])
    expect(sent).not.toContainEqual([255])
    expect(sent).not.toContainEqual([144,63,80])
    expect(release).toHaveBeenCalledExactlyOnceWith(sent.length)
  }finally{owner.abort()}
})

it('retires Thru on silent output loss and preserves the failed note release warning',async()=>{
  vi.useFakeTimers()
  const {start,input,port,send,owner,lost,release,sent}=setup()
  try{
    let connected=true
    Object.assign(port,{checkConnection:()=>connected})
    await start()
    send(input,144,62,81)
    vi.advanceTimersByTime(200)
    expect(sent).toEqual([[144,62,81]])
    connected=false
    port.send=()=>{throw Error('USB device gone')}
    vi.advanceTimersByTime(200)
    expect(owner.signal.aborted).toBe(true)
    expect(release).toHaveBeenCalledOnce()
    expect(lost).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('reset failed'))
    expect(vi.getTimerCount()).toBe(0)
  }finally{owner.abort();vi.useRealTimers()}
})

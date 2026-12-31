import { afterEach, expect, it, vi } from 'vitest'

function setup(origin = 'https://appassets.androidplatform.net') {
  const calls: string[] = []
  const port = {
    onmessage: null as ((message: { data: string }) => void) | null,
    answer: 'ok',
    postMessage(data: string) {
      calls.push(data)
      if (data !== 'abort') queueMicrotask(() => port.onmessage?.({ data: port.answer }))
    },
  }
  const values = new Map<string,string>()
  vi.stubGlobal('localStorage', {
    getItem: (key:string) => values.get(key) ?? null,
    setItem: (key:string,value:string) => values.set(key,value),
    removeItem: (key:string) => values.delete(key),
  })
  vi.stubGlobal('location', { origin })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { OpenStudioFiles: port, setTimeout, clearTimeout }))
  return { calls, port }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('never trusts an injected Android object on the ordinary site', async () => {
  const { calls } = setup('https://studio.openstudio.org.in')
  const api = await import('./android')
  await expect(api.pendingTake(crypto.randomUUID(),'A',new Map(),new AbortController().signal,vi.fn())).rejects.toThrow()
  expect(() => api.recorder('A')).toThrow()
  await expect(api.androidExport(new Blob(['local']), 'test.wav')).rejects.toThrow()
  expect(calls).toEqual([])
})

const pageBytes=1024*1024
const input=new Uint8Array(pageBytes+50).map((_,i)=>i%251)
const hint=(ticket:string)=>window.dispatchEvent(new CustomEvent('openstudio-take',{detail:ticket}))
const readPage=(options:RequestInit,change:Record<string,string>={},extra=0)=>{
  const request=new Headers(options.headers)
  const offset=Number(request.get('X-OpenStudio-Offset'))
  const data=input.slice(offset,offset+pageBytes)
  return new Response(extra ? new Uint8Array(data.length+extra) : data,{headers:{
    'X-OpenStudio-Ticket':request.get('X-OpenStudio-Ticket')!,
    'X-OpenStudio-Offset':String(offset),'X-OpenStudio-Total':String(input.length),
    'Content-Length':String(data.length),...change,
  }})
}
async function launch(){
  const {calls}=setup()
  const api=await import('./android')
  const notify=vi.fn()
  const detach=api.listenForTake(notify)
  api.recorder('A',12345)
  expect(calls[0]).toBe('ready')
  expect(calls[1]).toMatch(/^recorder:/)
  const ticket=calls[1].slice('recorder:'.length)
  const signal=new AbortController().signal
  return {calls,api,notify,detach,ticket,signal}
}

it('queues one hint and acknowledges only after publishing every byte under an independent media ID',async()=>{
  const {calls,api,notify,detach,ticket,signal}=await launch()
  const fetch=vi.fn(async (_:string,options:RequestInit)=>readPage(options))
  vi.stubGlobal('fetch',fetch)
  hint(crypto.randomUUID())
  hint('bad')
  hint(ticket)
  hint(ticket)
  expect(notify.mock.calls).toEqual([[ticket]])
  expect(fetch).not.toHaveBeenCalled()
  const publish=vi.fn(async(file:File,asset:string,frame:number)=>{
    expect(frame).toBe(12345)
    expect(file.type).toBe('audio/wav')
    expect(file.name).toBe('Microphone.wav')
    expect(asset).not.toBe(ticket)
    expect(Buffer.from(await file.arrayBuffer()).equals(input)).toBe(true)
    expect(calls).toHaveLength(2)
    expect(()=>api.recorder('A')).toThrow()
  })
  await api.pendingTake(ticket,'A',new Map(),signal,publish)
  expect(publish).toHaveBeenCalledOnce()
  expect(calls.at(-1)).toBe('take-done:'+ticket)
  expect(fetch).toHaveBeenCalledTimes(2)
  for(const [i,[url,options]] of fetch.mock.calls.entries()){
    expect(url).toBe('/selected.wav')
    expect(options).toMatchObject({cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error'})
    expect(new Headers(options.headers).get('X-OpenStudio-Offset')).toBe(String(pageBytes*i))
  }
  detach?.()
  await expect(api.pendingTake(ticket,'A',new Map(),signal,publish)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('validates the launch position before opening Quick and after restoring its private binding',async()=>{
  const {calls}=setup()
  const api=await import('./android')
  for(const frame of [-1,1.5,NaN,Infinity,48000*1800])expect(()=>api.recorder('A',frame)).toThrow(/playhead/)
  expect(calls).toHaveLength(0)
  api.recorder('A',48000*1800-1)
  const ticket=calls[0].slice('recorder:'.length)
  const binding='openstudio.quick.import.v1'
  const original=JSON.parse(localStorage.getItem(binding)!)
  const fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  for(const frame of [undefined,null,'37',-1,3.2,48000*1800]){
    localStorage.setItem(binding,JSON.stringify({...original,frame}))
    await expect(api.pendingTake(ticket,'A',new Map(),new AbortController().signal,vi.fn())).rejects.toThrow()
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(calls).toHaveLength(1)
})

it('refuses a switched project or a stale ticket without reading the replacement',async()=>{
  const {api,ticket,signal,notify,calls}=await launch()
  const fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  await expect(api.pendingTake(ticket,'B',new Map(),signal,vi.fn())).rejects.toThrow(/project changed/)
  api.recorder('B')
  hint(ticket)
  await expect(api.pendingTake(ticket,'A',new Map(),signal,vi.fn())).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  expect(calls.some(c=>c.startsWith('take-done:'))).toBe(false)
})

it('preserves the offer on failed publication and recognizes a committed source after restart',async()=>{
  const {api,ticket,signal,calls,detach}=await launch()
  const fetch=vi.fn(async (_:string,options:RequestInit)=>readPage(options))
  vi.stubGlobal('fetch',fetch)
  const publish=vi.fn(async (_file:File,_asset:string)=>{throw Error('Quota failure')})
  hint(ticket)
  await expect(api.pendingTake(ticket,'A',new Map(),signal,publish)).rejects.toThrow('Quota failure')
  expect(calls).toHaveLength(2)
  const asset=publish.mock.calls[0][1]
  detach?.()
  vi.resetModules()
  const reopened=await import('./android')
  const notify=vi.fn()
  reopened.listenForTake(notify)
  hint(ticket)
  expect(notify).toHaveBeenCalledWith(ticket)
  await reopened.pendingTake(ticket,'A',new Map([[asset,true]]),signal,publish)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(publish).toHaveBeenCalledOnce()
  expect(calls.at(-1)).toBe('take-done:'+ticket)
})

it('refuses a torn, oversized, misbound or changed page before exposing any file',async()=>{
  const {api,ticket,signal,calls}=await launch()
  const publish=vi.fn()
  const changes:Record<string,string>[]=[
    {'X-OpenStudio-Ticket':crypto.randomUUID()},
    {'X-OpenStudio-Offset':'0'},
    {'X-OpenStudio-Total':String(input.length+2)},
    {'X-OpenStudio-Total':String(1152*1024*1024+2)},
    {'Content-Length':'999999999'},
  ]
  for(const change of changes){
    vi.stubGlobal('fetch',vi.fn().mockImplementationOnce(async (_:string,o:RequestInit)=>readPage(o))
      .mockImplementationOnce(async (_:string,o:RequestInit)=>readPage(o,change)))
    await expect(api.pendingTake(ticket,'A',new Map(),signal,publish)).rejects.toThrow(/transferred/)
  }
  for(const extra of [-1,1]){
    vi.stubGlobal('fetch',async (_:string,o:RequestInit)=>readPage(o,{},extra))
    await expect(api.pendingTake(ticket,'A',new Map(),signal,publish)).rejects.toThrow(/transferred/)
  }
  expect(publish).not.toHaveBeenCalled()
  expect(calls).toHaveLength(2)
})

it('cancels the exact offer, rejects concurrent reads and never silently retries a cancelled take',async()=>{
  const {api,ticket,signal,calls}=await launch()
  const publish=vi.fn()
  const abort=new AbortController()
  const fetch=vi.fn(async (_:string,o:RequestInit)=>readPage(o))
  vi.stubGlobal('fetch',fetch)
  const first=api.pendingTake(ticket,'A',new Map(),abort.signal,publish)
  const second=api.pendingTake(ticket,'A',new Map(),signal,publish)
  abort.abort()
  await expect(second).rejects.toThrow()
  await expect(first).rejects.toThrow()
  expect(fetch).toHaveBeenCalledOnce()
  expect(calls.at(-1)).toBe('take-cancel:'+ticket)
  vi.resetModules()
  const reopened=await import('./android')
  const notify=vi.fn()
  reopened.listenForTake(notify)
  hint(ticket)
  expect(notify).not.toHaveBeenCalled()
  await expect(reopened.pendingTake(ticket,'A',new Map(),signal,publish)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledOnce()
  expect(publish).not.toHaveBeenCalled()
  expect(calls.some(c=>c.startsWith('take-done:'))).toBe(false)
})

it('bounds the transfer, preserves every byte and waits for each acknowledgement', async () => {
  const { calls } = setup()
  const { androidExport } = await import('./android')
  const data = Uint8Array.from({ length: 200001 }, (_, i) => i % 256)
  const first = androidExport(new Blob([data]), 'song/title.wav')
  expect(calls).toEqual(['begin:200001:song_title.wav'])
  await expect(androidExport(new Blob(['another']), 'test.zip')).rejects.toThrow('busy')
  await first
  expect(calls.at(-1)).toBe('finish')
  expect(calls).toHaveLength(5)
  const blocks = calls.slice(1, -1).map(s => Buffer.from(s.slice(5), 'base64'))
  expect(blocks.every(block => block.length <= 96 * 1024)).toBe(true)
  expect(Buffer.concat(blocks).equals(data)).toBe(true)
})

it('aborts cancelled or failed writes and allows another attempt', async () => {
  const { port, calls } = setup()
  const { androidExport } = await import('./android')
  port.answer = 'cancel'
  await expect(androidExport(new Blob(['test']), 'test.zip')).rejects.toMatchObject({name:'AbortError',message:'Export cancelled.'})
  expect(calls).toEqual(['begin:4:test.zip', 'abort'])
  port.answer = 'error'
  await expect(androidExport(new Blob(['test']), 'test.wav')).rejects.toThrow('failed')
  port.answer = 'ok'
  await androidExport(new Blob(['test']), 'test.wav')
  expect(calls.at(-1)).toBe('finish')
})

it('retires a stalled local export read and ignores its bytes after a retry',async()=>{
  vi.useFakeTimers()
  try{
    const {calls,port}=setup()
    const {androidExport}=await import('./android')
    const blob=new Blob(['old'])
    let resolveRead!:(bytes:ArrayBuffer)=>void
    const pending=new Promise<ArrayBuffer>(resolve=>{resolveRead=resolve})
    const part=blob.slice()
    const read=vi.spyOn(part,'arrayBuffer').mockReturnValue(pending)
    vi.spyOn(blob,'slice').mockReturnValue(part)
    const failed=vi.fn()
    const attempt=androidExport(blob,'old.wav').catch(failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(30001)
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringMatching(/timed out/i)}))
    expect(port.onmessage).toBeNull()
    await androidExport(new Blob(['new']),'new.wav')
    resolveRead(new ArrayBuffer(3))
    await attempt
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['begin:3:old.wav','abort','begin:3:new.wav','data:bmV3','finish'])
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

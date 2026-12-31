import { afterEach, describe, expect, it, vi } from 'vitest'
import { huggingface } from './huggingface'
import { Pause, Reconnect, Retry } from './transport'
import { importCode, newCode, seal } from '../private'

const hub = 'https://huggingface.co'
const cas = 'https://cas-server.xethub.hf.co'
const name = 'OpenStudio.osmirror'
const id = '0123456789abcdef01234567'
const first = 'first-test-access-token'
const xet = 'test-xet-storage-only'
const entry = () => crypto.randomUUID()+'.oschunk'
async function sample() {
  return seal(new Blob([crypto.getRandomValues(new Uint8Array(1000))]),await importCode(newCode()))
}
function setup() {
  const user:Record<string,unknown> = {type:'user',name:'Artist',id,canPay:false,isPro:false}
  const metadata = {id:'Artist/openstudio-'+crypto.randomUUID(),_id:'ab'.repeat(12),author:'Artist',
    repoType:'bucket',private:true,disabled:false,cdnRegions:[] as string[],totalFiles:0,size:0}
  const files:Record<string,unknown>[] = []
  const requests:{url:string;method:string;access:string|null;credentials?:string;redirect?:string}[] = []
  const state = {user,metadata,discover:[metadata],files,requests,status:0,headers:{'retry-after':'93'} as Record<string,string>,renew:false,cas,error:false,fail:false,body:new Uint8Array(0)}
  const token = vi.fn(async (renew?:boolean)=>renew?'renewed-test-access':first)
  const server = vi.fn(async (input:RequestInfo|URL,init:RequestInit={})=>{
    const url = String(input)
    const path = new URL(url).pathname
    const method = init.method ?? 'GET'
    const access = new Headers(init.headers).get('Authorization')
    requests.push({url,method,access,credentials:init.credentials,redirect:init.redirect})
    if (state.status) return new Response(null,{status:state.status,headers:state.headers})
    if (state.renew) {
      state.renew=false
      return new Response(null,{status:401})
    }
    if (path==='/api/whoami-v2') return Response.json(user)
    if (path==='/api/buckets/Artist') return Response.json(state.discover)
    if (path.endsWith('/tree')) return Response.json(files)
    if (path.endsWith('/xet-write-token')) return Response.json({casUrl:state.cas,exp:Math.floor(Date.now()/1000)+3600,accessToken:xet})
    if (path.startsWith('/v1/chunks/')) return new Response(null,{status:404})
    if (path.startsWith('/v1/xorbs/')) {
      const body = new Uint8Array(await new Response(init.body).arrayBuffer())
      const parts = []
      for (let at=0;at<body.length;) {
        const size = body[at+1]+body[at+2]*256+body[at+3]*65536
        if (body[at+4]!==0 || !size) throw Error('Expected incompressible ciphertext')
        parts.push(body.slice(at+8,at+8+size))
        at += 8+size
      }
      state.body=new Uint8Array(await new Blob(parts).arrayBuffer())
      return new Response()
    }
    if (path==='/v1/shards') return new Response()
    if (path.endsWith('/batch')) {
      const op=JSON.parse(String(init.body))
      if (state.error) return Response.json({success:false,failed:[{}]})
      files.push({type:'file',path:op.path,size:state.body.length,xetHash:op.xetHash})
      metadata.totalFiles++
      metadata.size+=state.body.length
      if (state.fail) throw Error('Lost network reply')
      return Response.json({success:true,processed:1,succeeded:1,failed:[]})
    }
    if (path.includes('/resolve/')) return new Response(state.body)
    if (method==='POST' && path.startsWith('/api/buckets/Artist/openstudio-')) {
      if (JSON.parse(String(init.body)).visibility!=='private') throw Error('Not private')
      metadata.id = path.slice('/api/buckets/'.length)
      return Response.json({id:metadata._id})
    }
    if (path==='/api/buckets/'+metadata.id) return Response.json(metadata)
    if (path.startsWith('/api/buckets/Artist/openstudio-')) return new Response(null,{status:404})
    throw Error('Unexpected test endpoint')
  })
  vi.stubGlobal('fetch',server)
  return {api:huggingface(token),token,state,server}
}
afterEach(()=>{vi.unstubAllGlobals()})

describe('personal Hugging Face bucket adapter',()=>{
  it('uses the real Xet encoder with intercepted network I/O and validates uploaded ciphertext on another session',async()=>{
    const {api,state,token}=setup()
    const target = await api.create()
    expect(await api.discover()).toEqual([target])
    const remote = api.open(target)
    expect((await remote.list()).size).toBe(0)
    const data=await sample()
    await remote.create(name,data)
    const second = huggingface(token).open(target)
    const index = await second.list()
    expect(index.size).toBe(1)
    const payload=await second.read(name,index.get(name)!)
    expect(new Uint8Array(await payload.arrayBuffer())).toEqual(new Uint8Array(await data.arrayBuffer()))
    await expect(second.create(name,data)).rejects.toThrow(Retry)
    expect(state.requests.filter(q=>q.url.endsWith('/batch'))).toHaveLength(1)
    expect(state.requests.some(q=>q.url===cas+'/v1/shards')).toBe(true)
    for (const req of state.requests) {
      const host=new URL(req.url).origin
      expect([hub,cas]).toContain(host)
      expect(req.access).toBe('Bearer '+(host===hub?first:xet))
      expect(req.credentials).toBe('omit')
      expect(req.redirect).toBe(req.url.includes('/resolve/')?'follow':'error')
      expect(['POST','GET']).toContain(req.method)
    }
    state.body[0]^=1
    await expect(second.read(name,index.get(name)!)).rejects.toThrow(/readback/)
  })
  it('reuses its reserved bucket name after restart without accepting an owner change or path injection',async()=>{
    const {api,state,token}=setup()
    const reserved=await api.reserve!()
    expect(()=>api.open(reserved)).toThrow(Pause)
    expect(state.requests.every(q=>q.method==='GET')).toBe(true)
    const target=await api.create(reserved)
    expect(await huggingface(token).create(reserved)).toEqual(target)
    state.metadata.private=false
    await expect(api.create(reserved)).rejects.toThrow(Pause)
    await expect(api.create({...reserved,id:'Artist/../other'})).rejects.toThrow(Pause)
    state.user.id='ef'.repeat(12)
    await expect(api.create(reserved)).rejects.toThrow(Pause)
    expect(state.requests.filter(q=>q.method==='POST')).toHaveLength(1)
  })
  it.each([true,false])('isolates restricted projects during discovery (restricted first %s)',async first=>{
    const {api,state}=setup()
    const good=await api.create()
    const bad={...state.metadata,id:'Artist/openstudio-'+crypto.randomUUID(),_id:'bc'.repeat(12),cdnRegions:['us']}
    state.discover=first?[bad,state.metadata]:[state.metadata,bad]
    await expect(api.discover()).resolves.toEqual([good])
    state.discover=[bad]
    await expect(api.discover()).rejects.toThrow(Pause)
    state.discover=[state.metadata,state.metadata]
    await expect(api.discover()).rejects.toThrow(Pause)
  })

  it('lists and reads a racing personal bucket without staging another upload',async()=>{
    const {api,state}=setup()
    const target=await api.create()
    const remote=api.open(target)
    const data=await sample()
    await remote.create(name,data)
    const item=state.files[0]
    for(let i=0;i<288;i++)state.files.push({...item,path:String(item.path).replace(name,entry()),size:4194304})
    state.metadata.size+=1152*1048576
    state.metadata.totalFiles+=288
    await expect(api.discover()).resolves.toEqual([target])
    const catalog=await remote.list()
    expect((await remote.read(name,catalog.get(name)!)).size).toBe(data.size)
    await expect(remote.create(entry(),data)).rejects.toThrow(Pause)
    expect(state.requests.filter(r=>r.url.endsWith('/xet-write-token'))).toHaveLength(1)
  })

  it('requires confirmed nonpaying users before creating any bucket',async()=>{
    for (const update of [{isPro:true},{canPay:true},{canPay:undefined},{billingMode:'postpaid'},{type:'org'}]) {
      const {state,api}=setup()
      Object.assign(state.user,update)
      await expect(api.create()).rejects.toThrow(/free personal/)
      expect(state.requests.map(q=>q.method)).toEqual(['GET'])
    }
  })
  it('rejects a re-created, public, disabled, prewarmed or over-limit bucket and a changed identity',async()=>{
    for (const update of [{_id:'de'.repeat(12)},{private:false},{author:'elsewhere'},{disabled:true},{cdnRegions:['us']},
      {size:2*1152*1048576+1},{totalFiles:16385}]) {
      const {state,api}=setup()
      const remote=api.open(await api.create())
      Object.assign(state.metadata,update)
      await expect(remote.inspect()).rejects.toThrow(Pause)
    }
    const {state,api}=setup()
    const target=await api.create()
    state.user.id='ef'.repeat(12)
    await expect(api.open(target).list()).rejects.toThrow(/original/)
    expect(()=>api.open({...target,id:'Artist/../secret:'+target.id})).toThrow(Pause)
  })
  it('stops before staging media if the bucket was made public after listing',async()=>{
    const {api,state}=setup()
    const remote=api.open(await api.create())
    await remote.list()
    state.metadata.private=false
    await expect(remote.create(name,await sample())).rejects.toThrow(/private/)
    expect(state.requests.some(request=>request.url.endsWith('/xet-write-token'))).toBe(false)
  })
  it('will not fetch a path substituted through a listing object or a canceled grant',async()=>{
    const {api,state,token}=setup()
    const target=await api.create()
    const remote=api.open(target)
    await remote.create(name,await sample())
    const item=(await remote.list()).get(name)!
    item.version='e'.repeat(64)+':'+item.version.slice(65)
    await expect(remote.read(name,item)).rejects.toThrow(Retry)
    const controller=new AbortController()
    controller.abort()
    token.mockClear()
    const before=state.requests.length
    await expect(huggingface(token,controller.signal).discover()).rejects.toMatchObject({name:'AbortError'})
    expect(state.requests).toHaveLength(before)
    expect(token).not.toHaveBeenCalled()
  })
  it.each(['private','owner','billing','replaced'])('revalidates %s immediately before downloading a listed file',async reason=>{
    const {api,state}=setup()
    const remote=api.open(await api.create())
    await remote.create(name,await sample())
    const previous=(await remote.list()).get(name)!
    if (reason==='private') state.metadata.private=false
    if (reason==='owner') state.user.id='cf'.repeat(12)
    if (reason==='billing') state.user.canPay=true
    if (reason==='replaced') state.metadata._id='cd'.repeat(12)
    await expect(remote.read(name,previous)).rejects.toThrow(Pause)
    expect(state.requests.some(r=>r.url.includes('/resolve/'))).toBe(false)
  })
  it('discards a valid payload if the bucket is made public during transfer',async()=>{
    const {api,state,server}=setup()
    const remote=api.open(await api.create())
    await remote.create(name,await sample())
    const known=(await remote.list()).get(name)!
    const serve=server.getMockImplementation()!
    server.mockImplementation(async(input,init)=>{
      const response=await serve(input,init)
      if(String(input).includes('/resolve/'))state.metadata.private=false
      return response
    })
    await expect(remote.read(name,known)).rejects.toThrow(/private/)
  })
  it('refuses incomplete listings even within the object and byte limits',async()=>{
    const {api,state}=setup()
    const remote=api.open(await api.create())
    state.metadata.totalFiles=1
    await expect(remote.list()).rejects.toThrow(Retry)
    state.metadata.totalFiles=0
    state.metadata.size=50
    await expect(remote.list()).rejects.toThrow(Retry)
  })
  it('checks renewed account before retrying a 401 on the commit endpoint',async()=>{
    const {api,state,server}=setup()
    const remote=api.open(await api.create())
    const serve=server.getMockImplementation()!
    let attempts=0
    server.mockImplementation(async(input,init)=>{
      if(String(input).endsWith('/batch')){
        attempts++
        state.user.id='ff'.repeat(12)
        return new Response(null,{status:401})
      }
      return serve(input,init)
    })
    await expect(remote.create(name,await sample())).rejects.toThrow(/original/)
    expect(attempts).toBe(1)
    expect(state.files).toHaveLength(0)
  })
  it('defers publication after another writer swaps same-size media during Xet staging',async()=>{
    const {api,state,server}=setup()
    const remote=api.open(await api.create())
    await remote.create(name,await sample())
    const serve=server.getMockImplementation()!
    server.mockImplementation(async(input,init)=>{
      const response=await serve(input,init)
      if(String(input).endsWith('/v1/shards'))state.files[0].xetHash='ea'.repeat(32)
      return response
    })
    await expect(remote.create(entry(),await sample())).rejects.toThrow(Retry)
    expect(state.requests.filter(r=>r.url.endsWith('/batch'))).toHaveLength(1)
    expect(state.files).toHaveLength(1)
    expect(remote.trash).toBeUndefined()
  })
  it('bounds eligibility queries while checking private bucket metadata on both sides of every download',async()=>{
    // Cold history. Move the clock by one request interval per mock reply.
    // No actual wait, provider or authenticated network session is used.
    vi.useFakeTimers({toFake:['Date']})
    try {
      const {api,state,server}=setup()
      const remote=api.open(await api.create())
      const data=await sample()
      state.body=new Uint8Array(await data.arrayBuffer())
      const digest=Buffer.from(await crypto.subtle.digest('SHA-256',state.body)).toString('hex')
      for(let i=0;i<512;i++) state.files.push({type:'file',
        path:'openstudio/v1/'+crypto.randomUUID()+'.osrevision.'+digest,xetHash:digest,size:data.size})
      state.metadata.size=state.files.length*data.size
      state.metadata.totalFiles=state.files.length
      const listed=await remote.list()
      const serve=server.getMockImplementation()!
      server.mockImplementation(async(input,init)=>{
        vi.setSystemTime(Date.now()+500)
        return serve(input,init)
      })
      state.requests.length=0
      for(const [key,info] of listed) await remote.read(key,info)
      expect(state.requests.filter(r=>r.url.endsWith('/api/buckets/'+state.metadata.id))).toHaveLength(1024)
      expect(state.requests.filter(r=>r.url.endsWith('/api/whoami-v2')).length).toBeLessThanOrEqual(28)
      expect(state.requests.length).toBeLessThanOrEqual(1564)
      vi.setSystemTime(Date.now()+30000)
      state.user.canPay=true
      const [firstKey,firstInfo]=listed.entries().next().value!
      await expect(remote.read(firstKey,firstInfo)).rejects.toThrow(/free personal/)
    } finally {vi.useRealTimers()}
  })
  it('does not follow a changed CAS URL or accept a failed batch',async()=>{
    const {api,state}=setup()
    state.cas='https://other.invalid'
    const remote=api.open(await api.create())
    await expect(remote.create(entry(),await sample())).rejects.toThrow(Pause)
    expect(state.requests.every(q=>q.url.startsWith(hub+'/'))).toBe(true)
    state.cas=cas
    state.error=true
    await expect(remote.create(entry(),await sample())).rejects.toThrow(/publication/)
    expect(state.files).toEqual([])
  })
  it('reconciles a lost publication response without a second write',async()=>{
    const {api,state}=setup()
    const remote = api.open(await api.create())
    const bytes=await sample()
    state.fail=true
    await expect(remote.create(name,bytes)).rejects.toThrow(Retry)
    await expect(remote.create(name,bytes)).rejects.toThrow(Retry)
    expect(state.files).toHaveLength(1)
    expect(state.requests.filter(q=>q.url.endsWith('/batch'))).toHaveLength(1)
    expect(await remote.read(name,(await remote.list()).get(name)!)).toBeInstanceOf(Blob)
  })
  it('refuses unrelated files, same-name collisions, links, oversize parts and plaintext',async()=>{
    const {api,state}=setup()
    const remote=api.open(await api.create())
    const row={path:'openstudio/v1/'+name+'.'+'f'.repeat(64),xetHash:'f'.repeat(64),size:96,type:'file'}
    for (const value of [[{...row,path:'unrelated'}],[row,{...row,path:row.path.slice(0,-1)+'b'}],
      [{...row,mode:0o120777}],[{...row,size:4096}]]) {
      state.files.splice(0,state.files.length,...value)
      await expect(remote.list()).rejects.toThrow(Pause)
    }
    await expect(remote.create('other.wav',await sample())).rejects.toThrow(Pause)
    await expect(remote.create(name,new Blob([new Uint8Array(128)]))).rejects.toThrow(/encrypted/)
  })
  it('refreshes once, respects limits, and stops on loss of access',async()=>{
    const {api,state,token}=setup()
    state.renew=true
    await api.discover()
    expect(token).toHaveBeenCalledWith(true)
    state.status=429
    await expect(api.discover()).rejects.toMatchObject({delayMs:93000})
    state.headers={'retry-after':'corrupt','ratelimit':'"api";r=0;t=177'}
    await expect(api.discover()).rejects.toMatchObject({delayMs:177000})
    const now=Date.UTC(2026,11,29)
    const spy=vi.spyOn(Date,'now').mockReturnValue(now)
    try{
      state.headers={'retry-after':new Date(now+810000).toUTCString()}
      for(const status of [429,503]){
        state.status=status
        await expect(api.discover()).rejects.toMatchObject({delayMs:810000})
      }
    }finally{spy.mockRestore()}
    state.status=401
    await expect(api.discover()).rejects.toThrow(Reconnect)
    state.status=403
    await expect(api.discover()).rejects.toThrow(Pause)
    state.status=507
    await expect(api.discover()).rejects.toThrow(/storage/)
  })
})

import {mirrorLimits,recoveryLimits} from '../limits'
import {retryDelay} from './retry'
import { uploadFiles } from '@huggingface/hub'
import { Pause, Reconnect, Retry, type Destination, type Entry, type ProviderAPI, type Remote, type Token } from './transport'

// The broker limits grants to profile, openid, read-billing and contribute-repos.
// Use one new private bucket per project. No S3 key or payment credentials.
const HUB = 'https://huggingface.co'
const CAS = 'https://cas-server.xethub.hf.co'
const DELIVERY = new Set([HUB,CAS,'https://cas-bridge.xethub.hf.co','https://transfer.xethub.hf.co',
  'https://us.aws.cdn.hf.co','https://us.gcp.cdn.hf.co','https://cdn-lfs-us-1.hf.co'])
const PREFIX = 'openstudio/v1/'
const ID = /^[a-f0-9]{24}$/
const USER = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/
const BUCKET = /^openstudio-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const OBJECT = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:oschunk|osrevision)$/
const SHA = /^[a-f0-9]{64}$/
const FORMAT = 'Unexpected Hugging Face response. Sync paused.'
const ELIGIBLE = 'Hugging Face must confirm a free personal account without payment capability.'
const PRIVATE = 'Use a private OpenStudio bucket in the original personal account without CDN prewarming.'
const FULL = 'Hugging Face project storage limit reached. Your local edits are safe.'
const RACE = 'Hugging Face changed during sync. Checking again.'
type Row = Record<string,unknown>
type User = { id:string; name:string }
function check(value:unknown, message=FORMAT):asserts value {
  if (!value) throw new Pause(message)
}
function object(value:unknown):value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function filename(name:string, size:number) {
  check(name === 'OpenStudio.osmirror' || OBJECT.test(name),'Unexpected object in this Hugging Face bucket.')
  const max = name === 'OpenStudio.osmirror' ? 4095 : name.endsWith('.oschunk') ? 4194304+36 : 262144
  check(Number.isSafeInteger(size) && size > 36 && size <= max)
}
async function hash(data:Blob) {
  const bytes = await crypto.subtle.digest('SHA-256',await data.arrayBuffer())
  return Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('')
}
async function bounded(response:Response, limit:number):Promise<Blob> {
  const body = response.body
  check(body && Number(response.headers.get('content-length')) <= limit)
  const reader = body.getReader()
  const parts:Uint8Array<ArrayBuffer>[] = []
  let bytes = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) return new Blob(parts)
      bytes += value.byteLength
      check(bytes<=limit)
      parts.push(new Uint8Array(value))
    }
  } finally { await reader.cancel().catch(()=>{}) }
}
async function json(response:Response, limit=1048576):Promise<unknown> {
  const blob = await bounded(response,limit)
  try { return JSON.parse(await blob.text()) }
  catch { throw new Pause(FORMAT) }
}
class Missing extends Pause {}
function verify(response:Response) {
  const {status} = response
  if (status === 429) {
    const reset=response.headers.get('ratelimit')?.match(/;\s*t=(\d+)(?=\s*(?:[;,]|$))/)?.[1]
    const fallback=retryDelay(reset??null)
    throw new Retry('Hugging Face rate limit. Waiting before retrying.',retryDelay(response.headers.get('retry-after'),fallback))
  }
  if (status === 404) throw new Missing('Hugging Face project unavailable. Check the original account.')
  if (status === 401) throw new Reconnect('Reconnect Hugging Face to resume.')
  if (status === 403) throw new Pause('Hugging Face denied bucket access. Check the grant and your free storage.')
  if ([402,413,507].includes(status)) throw new Pause(FULL)
  if (status >= 500 || [408,409,412,425].includes(status)) throw new Retry(RACE,retryDelay(response.headers.get('retry-after')))
  check(response.ok)
}
function bucket(meta:unknown,user:User,budget:typeof mirrorLimits|typeof recoveryLimits=mirrorLimits):Destination {
  check(object(meta) && typeof meta._id==='string' && ID.test(meta._id) && typeof meta.id==='string' &&
    meta.id.startsWith(user.name+'/') && meta.author===user.name && meta.repoType==='bucket' &&
    meta.private===true && !meta.disabled && Array.isArray(meta.cdnRegions) && meta.cdnRegions.length===0,PRIVATE)
  const label = meta.id.slice(user.name.length+1)
  check(BUCKET.test(label),PRIVATE)
  check(typeof meta.size==='number' && Number.isSafeInteger(meta.size) && meta.size>=0 && meta.size<=budget.bytes &&
    typeof meta.totalFiles==='number' && Number.isSafeInteger(meta.totalFiles) &&
    meta.totalFiles>=0 && meta.totalFiles<=budget.objects,FULL)
  return {owner:user.id,id:meta.id+':'+meta._id,label}
}

export function huggingface(token:Token, signal?:AbortSignal):ProviderAPI {
  // A small initial burst, followed by roughly 2 requests per second. Keep
  // the rate budget for the whole pass, including readbacks and Xet requests.
  let allowance = 60, tick = Date.now()
  async function send(url:string, init:RequestInit, download=false) {
    signal?.throwIfAborted()
    const now = Date.now()
    allowance = Math.min(60,allowance+Math.max(0,now-tick)/500)
    tick = now
    if (--allowance<0) await new Promise(resolve=>setTimeout(resolve,-allowance*500))
    signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(60000)
    const stop = signal ? AbortSignal.any([signal,timeout]) : timeout
    try {
      const res = await fetch(url,{...init,credentials:'omit',cache:'no-store',mode:'cors',referrerPolicy:'no-referrer',
        redirect:download?'follow':'error',signal:stop})
      if (download && res.url) check(DELIVERY.has(new URL(res.url).origin))
      return res
    } catch (e) {
      signal?.throwIfAborted()
      if (e instanceof Pause) throw e
      throw new Retry('Hugging Face unreachable. Retrying later.')
    }
  }
  // Every bearer, including one silently replaced between two Hub calls,
  // must belong to the same verified nonpaying personal account.
  let identity:User|undefined, verifiedToken:string|undefined
  async function authorize(bearer:string) {
    verifiedToken=undefined
    check(/^[!-~]{1,8192}$/.test(bearer),ELIGIBLE)
    const response=await send(HUB+'/api/whoami-v2',{headers:{Authorization:'Bearer '+bearer}})
    verify(response)
    const data = await json(response)
    check(object(data) && data.type==='user' && typeof data.id==='string' && ID.test(data.id) &&
      typeof data.name==='string' && USER.test(data.name) && data.isPro===false && data.canPay===false &&
      (data.billingMode===undefined || data.billingMode==='prepaid'),ELIGIBLE)
    check(!identity || identity.id===data.id && identity.name===data.name,
      'Reconnect the original Hugging Face account.')
    identity={id:data.id,name:data.name}
    verifiedToken=bearer
    return identity
  }
  async function user():Promise<User> {
    signal?.throwIfAborted()
    try {return await authorize(await token(false))}
    catch(error) {
      if (!(error instanceof Reconnect)) throw error
      signal?.throwIfAborted()
      return authorize(await token(true))
    }
  }
  async function hub(path:string,init:RequestInit={},download=false) {
    for (const renew of [false,true]) {
      signal?.throwIfAborted()
      const bearer=await token(renew)
      if (renew || bearer!==verifiedToken) {
        try {await authorize(bearer)}
        catch (error) {
          if (error instanceof Reconnect && !renew) continue
          throw error
        }
        // Renewed authorization does not retarget a pending publication.
        // Restart the pass so bucket identity and tree are checked again.
        if (init.method==='POST' || path.endsWith('/xet-write-token')) throw new Retry(RACE)
      }
      const headers=new Headers(init.headers)
      headers.set('Authorization','Bearer '+bearer)
      const res=await send(HUB+path,{...init,headers},download)
      if (res.status===401 && !renew) continue
      verify(res)
      return res
    }
    throw new Reconnect('Reconnect Hugging Face to resume.')
  }
  async function discover() {
    const account = await user()
    const items = await json(await hub('/api/buckets/'+account.name+'?search=openstudio-'))
    check(Array.isArray(items) && items.length<=1024)
    const choices:Destination[] = []
    const seen=new Set<string>()
    let restricted:Pause|undefined
    for (const item of items) {
      if (!object(item) || item.private!==true || item.disabled || typeof item.id!=='string' ||
          !BUCKET.test(item.id.slice(account.name.length+1))) continue
      check(!seen.has(item.id))
      seen.add(item.id)
      // The account and response envelope have already passed. Only
      // isolate the synchronous validation of this one candidate.
      try { choices.push(bucket(item,account,recoveryLimits)) }
      catch(error) {
        if(!(error instanceof Pause) || error instanceof Reconnect)throw error
        restricted=error
      }
    }
    if(!choices.length && restricted)throw restricted
    return choices
  }
  async function reserve() {
    const account = await user()
    const label = 'openstudio-'+crypto.randomUUID()
    // This ID contains no bucket database key. Only a confirmed bucket
    // descriptor from create() can pass open()'s stricter ID check.
    return {owner:account.id,id:account.name+'/'+label,label}
  }
  async function create(reserved?:Destination) {
    const account = await user()
    if (reserved) {
      check(reserved.owner===account.id && BUCKET.test(reserved.label) &&
        reserved.id===account.name+'/'+reserved.label,PRIVATE)
    }
    const path = '/api/buckets/'+(reserved?.id ?? account.name+'/openstudio-'+crypto.randomUUID())
    if (reserved) {
      try {
        const target=bucket(await json(await hub(path)),account)
        check(target.label===reserved.label,PRIVATE)
        return target
      } catch (error) { if (!(error instanceof Missing)) throw error }
    }
    const created = await json(await hub(path,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({visibility:'private',cdn:[]})}))
    const dest = bucket(await json(await hub(path)),account)
    check(object(created) && dest.id===path.slice('/api/buckets/'.length)+':'+created.id,PRIVATE)
    return dest
  }
  function open(destination:Destination):Remote {
    const {owner,id} = destination
    const [repo,db,extra] = id.split(':')
    const [artist,label,other] = repo.split('/')
    check(extra===undefined && other===undefined && ID.test(owner) && ID.test(db) &&
      USER.test(artist) && BUCKET.test(label) && destination.label===label,PRIVATE)
    const path = '/api/buckets/'+repo
    let catalog:Map<string,Entry>|undefined
    let used = 0
    // A cold restore can span hundreds of manifests. Check bucket privacy
    // around every download, but reuse the personal eligibility result for
    // at most 30 s during consecutive reads. Listing and writing always
    // start fresh. hub() still checks every new bearer before dispatch.
    let reader:User|undefined, checkedAt=0
    async function inspect(files?:number,bytes?:number,reading=false) {
      const now=Date.now()
      if (!reading || now<checkedAt || now-checkedAt>=30000) reader=undefined
      const account = reader ?? await user()
      if (reading && !reader) {reader=account; checkedAt=now}
      check(account.id===owner && account.name===artist,'Reconnect the original Hugging Face account.')
      const meta=await json(await hub(path))
      check(object(meta) && bucket(meta,account,recoveryLimits).id===id,PRIVATE)
      if (files!==undefined && (meta.totalFiles!==files || meta.size!==bytes)) throw new Retry(RACE)
    }
    async function list() {
      catalog = undefined
      await inspect()
      const entries = new Map<string,Entry>()
      let cursor = '', total = 0
      for (;;) {
        const page = await json(await hub(path+'/tree?recursive=true&limit=1000'+
          (cursor?'&startAfter='+encodeURIComponent(cursor):'')))
        check(Array.isArray(page) && page.length<=1000)
        for (const item of page) {
          check(object(item) && item.type==='file' && typeof item.path==='string' && item.path.startsWith(PREFIX) &&
            typeof item.size==='number' && typeof item.xetHash==='string' && SHA.test(item.xetHash) &&
            (item.mode===undefined || (typeof item.mode==='number' && (item.mode & 0o170000)===0o100000)))
          const name = item.path.slice(PREFIX.length,-65), digest = item.path.slice(-64)
          filename(name,item.size)
          check(item.path===PREFIX+name+'.'+digest && SHA.test(digest))
          check(!entries.has(name),'Conflicting Hugging Face copies found. Both are retained.')
          total += item.size
          check(entries.size<recoveryLimits.objects && total<=recoveryLimits.bytes,FULL)
          entries.set(name,{size:item.size,version:digest+':'+item.xetHash})
          cursor = item.path
        }
        if (page.length<1000) break
      }
      // Reject partial listings instead of accepting a truncated branch.
      await inspect(entries.size,total)
      used = total
      catalog = new Map(Array.from(entries,([k,value])=>[k,{...value}]))
      return entries
    }
    async function read(name:string,entry:Entry) {
      filename(name,entry.size)
      const rows=catalog, bytes=used
      const latest = rows?.get(name)
      if (!rows || !latest || latest.version!==entry.version || latest.size!==entry.size) throw new Retry(RACE)
      const digest = entry.version.slice(0,64)
      check(SHA.test(digest))
      await inspect(rows.size,bytes,true)
      // Only the authenticated Hub resolve endpoint may redirect a GET to
      // signed file storage. Fetch removes Authorization across origins.
      const data = await bounded(await hub('/buckets/'+repo+'/resolve/'+PREFIX+name+'.'+digest,{},true),entry.size)
      check(data.size===entry.size && await hash(data)===digest,'Hugging Face readback failed. Kept your local copy.')
      await inspect(rows.size,bytes,true)
      if (rows!==catalog || bytes!==used) throw new Retry(RACE)
      return data
    }
    async function put(name:string,bytes:Blob) {
      filename(name,bytes.size)
      check(await bytes.slice(0,8).text()==='OSPRIV01','Only encrypted Studio files can be synced.')
      // Revalidate before staging, then again before making the object visible.
      if (!catalog) await list()
      else await inspect(catalog.size,used)
      check(catalog)
      if (catalog.has(name)) throw new Retry(RACE)
      check(catalog.size<mirrorLimits.objects && used+bytes.size<=mirrorLimits.bytes,FULL)
      // Hub batch is mutable. Content-address each immutable name so even
      // concurrent, different ciphertexts never share an object path. A late
      // conflicting object is surfaced by list() rather than picking a winner.
      const sha = await hash(bytes)
      const file = PREFIX+name+'.'+sha
      const before=catalog
      let version = ''
      const upload:typeof fetch = async (input,init={})=>{
        check(typeof input==='string')
        const method = init.method ?? 'GET'
        if (input===HUB+path+'/xet-write-token' && method==='GET') {
          await inspect(before.size,used)
          const grant = await json(await hub(path+'/xet-write-token'),65536)
          check(object(grant) && grant.casUrl===CAS && typeof grant.accessToken==='string' &&
            /^[!-~]{8,16384}$/.test(grant.accessToken) && typeof grant.exp==='number' &&
            Number.isSafeInteger(grant.exp) && grant.exp>Date.now()/1000)
          return Response.json(grant)
        }
        if (input===HUB+path+'/batch' && method==='POST') {
          check(typeof init.body==='string' && init.body.length<1024)
          const op:unknown = JSON.parse(init.body)
          check(object(op) && op.type==='addFile' && op.path===file && typeof op.xetHash==='string' && SHA.test(op.xetHash))
          // Staging can take minutes. Re-list before publication to catch
          // concurrent heads, same-name races and same-size replacements.
          const current=await list()
          if (current.size!==before.size || current.has(name)) throw new Retry(RACE)
          for (const [key,previous] of before) {
            const fresh=current.get(key)
            if (!fresh || fresh.size!==previous.size || fresh.version!==previous.version) throw new Retry(RACE)
          }
          const result = await json(await hub(path+'/batch',{method,body:JSON.stringify({
            type:'addFile',path:file,xetHash:op.xetHash,
          }),headers:{'Content-Type':'application/x-ndjson'}}))
          check(object(result) && result.success===true && result.processed===1 && result.succeeded===1 &&
            Array.isArray(result.failed) && result.failed.length===0,'Hugging Face did not confirm publication.')
          version=sha+':'+op.xetHash
          return Response.json(result)
        }
        const url = new URL(input)
        const lookup = method==='GET' && /^\/v1\/chunks\/default\/[a-f0-9]{64}$/.test(url.pathname)
        check(url.origin===CAS && !url.username && !url.password && !url.search && !url.hash &&
          (lookup || (method==='POST' && (url.pathname==='/v1/shards' || /^\/v1\/xorbs\/default\/[a-f0-9]{64}$/.test(url.pathname)))))
        const headers = new Headers(init.headers)
        check(/^Bearer [!-~]{8,16384}$/.test(headers.get('Authorization') ?? ''))
        // The SDK never sees the Hub bearer. Only the short-lived Xet grant
        // crosses to the fixed storage endpoint, without redirects.
        const res = await send(input,{method,headers,body:init.body})
        if (lookup && res.status===404) return res
        if (res.status===401) throw new Retry('Hugging Face upload authorization expired. Retrying.')
        verify(res)
        if (lookup) return new Response(await bounded(res,64*1048576))
        await res.body?.cancel()
        return new Response(null,{status:200})
      }
      try {
        await uploadFiles({repo:{type:'bucket',name:repo},files:[{path:file,content:bytes}],
          fetch:upload,abortSignal:signal,useWebWorkers:false})
        check(version)
        if (!catalog) throw new Retry(RACE)
        catalog.set(name,{version,size:bytes.size})
        used+=bytes.size
      } catch (error) {
        catalog = undefined
        signal?.throwIfAborted()
        if (error instanceof Pause || error instanceof Retry) throw error
        throw new Retry('Interrupted Hugging Face upload. Checking the destination before retrying.')
      }
    }
    return {inspect,list,read,create:put}
  }
  return {identity:async()=>(await user()).id,discover,reserve,create,open}
}

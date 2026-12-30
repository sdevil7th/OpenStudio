import { newCode, seal, unseal } from '../private'
import { android } from '../../android'
import { androidCode } from './googleAndroid'
import type { Provider } from '../companion'
import { signInWait } from './retry'
import { Pause, Reconnect, Retry, type Token } from './transport'

export const authority = 'https://auth.openstudio.org.in'
export const studioWebsite = typeof location!=='undefined' && location.origin==='https://studio.openstudio.org.in'
export interface Authorization { provider:Provider; id:string }
type Session = Authorization & { owner?:string; previous?:Session; generation?:string; key:CryptoKey; capability:ArrayBuffer; ticket?:Ticket; bearer?:ArrayBuffer; expires?:number }
export type Login={auth:Authorization;ticket?:Ticket;owner?:string;generation?:string}
export type Ticket = { url:string; code:string; until:number; pollAfter?:number }
type Result = { accessToken:string; expiresIn:number }
const pending = 'Sign-in is still pending. Finish it in the browser.'
const missing = 'Sign in again to continue. Your project is saved locally.'

// Use a separate object store outside every editable project and export.
// Only a non-extractable CryptoKey and its sealed capabilities persist.
export async function local<T>(store:'account'|'cache', name:string, value?:T|null, expected?:string|null,
    merge?:(prior:T,next:T)=>T):Promise<T|undefined> {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const req = indexedDB.open('openstudio-personal-sync',1)
    req.onupgradeneeded = ()=>{ req.result.createObjectStore('account'); req.result.createObjectStore('cache') }
    req.onerror = ()=>reject(req.error)
    req.onsuccess = ()=>resolve(req.result)
  })
  try {
    return await new Promise<T|undefined>((resolve,reject)=>{
      const tx = db.transaction(expected && value===null ? ['account','cache'] : store,value===undefined?'readonly':'readwrite')
      const source = tx.objectStore(store)
      // A delayed token refresh must never restore a signed-out device or
      // replace a newer login. Compare and write in one durable transaction.
      if (expected!==undefined) {
        const read=source.get(name)
        read.onsuccess=()=>{
          if ((read.result?.generation??read.result?.id??null)!==expected) {tx.abort();return}
          if (value===null) {
            source.delete(name)
            const prefix=read.result.id+'/'
            tx.objectStore('cache').delete(IDBKeyRange.bound(prefix,prefix+'\uffff'))
          }
          else source.put(merge && read.result && value!==undefined?merge(read.result,value):value,name)
        }
        tx.onabort=()=>reject(tx.error ?? new Reconnect(missing))
        tx.oncomplete=()=>resolve(undefined)
      } else {
        const req = value===undefined ? source.get(name) : value===null ? source.delete(name) : source.put(value,name)
        tx.onabort = ()=>reject(tx.error)
        tx.oncomplete = ()=>resolve(value===undefined?req.result:undefined)
      }
    })
  } finally { db.close() }
}

// Only a sign-in from the Studio web app may set a short-lived device cookie.
// Token polling, renewal and sign-out remain capability-based on all platforms.
export function browserSignIn(provider:Provider) {
  return studioWebsite && (provider==='google' || provider==='huggingface')
}

async function call(session:Session, op:'start'|'token'|'disconnect'|'android', renew=false, code?:string) {
  const secret = await (await unseal(new Blob([session.capability]),session.key)).text()
  let reply:Response
  try {
    const credentials = op==='start' && browserSignIn(session.provider) ? 'include' : 'omit'
    reply = await fetch(authority+'/v1/'+op,{method:'POST',mode:'cors',credentials,cache:'no-store',
      redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:session.provider,session:secret,...(renew?{renew:true}:{}),...(op==='android'?{code}:{})})})
  } catch { throw new Retry('Connection unavailable. Check the network and Studio sign-in service.') }
  if (op==='android' && reply.status===428) throw new RenewConsent('Drive needs renewed consent for this device.')
  if (reply.status === 202) return
  if (reply.status === 401 || reply.status === 403) throw new Reconnect(missing)
  if (reply.status === 429) throw new Retry('Sign-in limit reached. Retrying later.',signInWait(reply.headers.get('Retry-After')))
  if (reply.status === 404 || reply.status === 503) throw new Retry('Studio sign-in is unavailable for this provider.',signInWait(reply.headers.get('Retry-After')))
  if (!reply.ok) throw new Retry('The sign-in service is unavailable. Try again later.')
  if (op === 'disconnect') {
    if (reply.status===200 && (await reply.json()).providerRevoked===false) throw new Pause('Revoke access in your provider settings.')
    return
  }
  const data = await reply.json()
  if (op==='start') {
    if (!/^https:\/\/auth\.openstudio\.org\.in\/connect\/[A-Za-z0-9_-]{43}$/.test(data?.url) ||
        typeof data?.code !== 'string' || !/^\d{8}$/.test(data.code)) throw new Pause('Invalid sign-in response.')
    return {url:data.url as string,code:data.code,until:Date.now()+600000}
  }
  if (typeof data?.accessToken !== 'string' || !/^[!-~]{12,8192}$/.test(data.accessToken) ||
      !Number.isFinite(data.expiresIn) || data.expiresIn <= 0) throw new Pause('Invalid access response.')
  return {accessToken:data.accessToken,expiresIn:data.expiresIn} as Result
}

export async function account(provider:Provider) {
  const item = await local<Session>('account',provider)
  if (!item) return
  return {auth:{provider,id:item.id},ticket:item.ticket,generation:item.generation,owner:item.owner}
}

// Replace login credentials independently from project keys. A pending web
// ticket may be cancelled, even across a restart. The original session stays
// sealed on this device and cannot be used through the pending ticket.
const generation=(s?:Session)=>s?.generation??s?.id??null
async function approve(session:Session,result:Result,expected:string|null){
  const token=async()=>result.accessToken
  const api=session.provider==='google'?(await import('./drive')).drive(token):
    (await import('./huggingface')).huggingface(token)
  const owner=await api.identity?.()
  const previous=session.previous
  if(!owner || session.owner&&session.owner!==owner || previous&&(previous.owner??session.owner)!==owner)
    throw new Reconnect('Choose the original account to resume. Your saved projects have not moved.')
  const bearer=await (await seal(new Blob([result.accessToken]),session.key)).arrayBuffer()
  const current:Session={...session,owner,bearer,expires:Date.now()+Math.min(3600,result.expiresIn)*1000,
    id:previous?.id??session.id,generation:crypto.randomUUID()}
  delete current.previous
  delete current.ticket
  await local('account',session.provider,current,expected)
  if(previous)await call(previous,'disconnect').catch(()=>{})
  return {auth:{provider:current.provider,id:current.id},owner,generation:current.generation}
}

class RenewConsent extends Error {}
export async function start(provider:Provider,linked?:{owner:string;id:string}):Promise<Login> {
  if (android && provider==='google' && !window.OpenStudioGoogleDrive)
    throw new Pause('This Android build cannot connect to Google Drive. Your local saves are safe.')
  const before=await local<Session>('account',provider)
  const previous=before?.ticket?before.previous:before
  const linkedOwner=linked?.owner
  if(previous && !previous.owner && (!linkedOwner || linked?.id!==previous.id))
    throw new Pause('Open a linked song to reconnect an older account, or keep your recovery codes and sign out first.')
  if(previous?.owner && linkedOwner && previous.owner!==linkedOwner)
    throw new Pause('Open a project from the signed-in account or sign out first.')
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const session: Session = {provider,id:crypto.randomUUID(),key,capability:await (await seal(new Blob([newCode()]),key)).arrayBuffer()}
  if(previous)session.previous=previous
  session.owner=linkedOwner
  if (provider==='google' && android && window.OpenStudioGoogleDrive) {
    const bridge=window.OpenStudioGoogleDrive
    const exchange=async (recover:boolean)=>call(session,'android',false,await androidCode(bridge,recover))
    let result
    try {
      result=await exchange(false).catch(error=>{
        if (!(error instanceof RenewConsent) ||
            !confirm('Allow Google to renew access for automatic sync on this device?')) throw error
        return exchange(true)
      })
      if (!result || !('accessToken' in result)) throw new Pause('No Drive session was received.')
      return await approve(session,result,generation(before))
    } catch (error) {
      if (result) await call(session,'disconnect').catch(()=>{})
      throw error
    }
  }
  const ticket = await call(session,'start')
  if (!ticket || !('url' in ticket)) throw new Pause('No sign-in link received.')
  try {await local('account',provider,{...session,ticket},generation(before))}
  catch(error){await call(session,'disconnect').catch(()=>{});throw error}
  if(before?.ticket)await call(before,'disconnect').catch(()=>{})
  return {auth:{provider,id:session.id},ticket}
}

async function active(auth:Authorization) {
  const item = await local<Session>('account',auth.provider)
  if (!item || item.id !== auth.id) throw new Reconnect(missing)
  return item
}

export async function completeTicket(auth:Authorization):Promise<Login|undefined>{
  const session=await active(auth)
  const ticket=session.ticket
  if(!ticket)throw new Reconnect(missing)
  const now=Date.now()
  const paused='Sign-in checks paused. Studio will retry automatically. Your project is saved here.'
  const expired='Sign-in will expire before the next check. Try again later. Your project is saved here.'
  if(!Number.isSafeInteger(ticket.until)||ticket.until<=now||ticket.until-now>600000)
    throw new Reconnect('Sign-in expired. Your project is saved here.')
  if(ticket.pollAfter!==undefined){
    if(!Number.isSafeInteger(ticket.pollAfter)||ticket.pollAfter>=ticket.until)throw new Reconnect(expired)
    if(ticket.pollAfter>now)throw new Retry(paused,ticket.pollAfter-now)
  }
  try {
    const result=await call(session,'token')
    if(result && 'accessToken' in result)return await approve(session,result,generation(session))
  } catch(error) {
    if(!(error instanceof Retry))throw error
    const pollAfter=Date.now()+error.delayMs
    try {
      // Concurrent sheets must never shorten a wait on the same ticket.
      await local<Session>('account',auth.provider,{...session,ticket:{...ticket,pollAfter}},generation(session),
        (prior,next)=>(prior.ticket?.pollAfter??0)>pollAfter?prior:next)
    } catch {
      throw new Reconnect('Unable to save the sign-in pause. Reopen storage before trying again.')
    }
    if(pollAfter>=ticket.until)throw new Reconnect(expired)
    throw new Retry(paused,error.delayMs)
  }
}

async function authorize(auth:Authorization,force=false) {
  const session = await active(auth)
  if (session.ticket)throw new Pause(pending)
  if (!force && session.bearer && (session.expires ?? 0)>Date.now()+60000)
    return (await unseal(new Blob([session.bearer]),session.key)).text()
  const result = await call(session,'token',force)
  if (!result || !('accessToken' in result)) return
  const bearer = await (await seal(new Blob([result.accessToken]),session.key)).arrayBuffer()
  const expires = Date.now()+Math.min(3600,result.expiresIn)*1000
  await local('account',auth.provider,{...session,ticket:undefined,bearer,expires},generation(session))
  return result.accessToken
}

export function tokens(auth:Authorization):Token {
  return async renew=>{
    const access = await authorize(auth,renew)
    if (!access) throw new Pause(pending)
    return access
  }
}

export async function forget(auth:Authorization,expectedGeneration?:string) {
  const item = await active(auth)
  if(expectedGeneration!==undefined && generation(item)!==expectedGeneration)throw new Reconnect(missing)
  // Cancelling a replacement restores the prior login and its key cache.
  const restore=item.previous?{...item.previous,generation:crypto.randomUUID()}:null
  await local('account',auth.provider,restore,generation(item))
  try { await call(item,'disconnect') }
  catch (error) {
    if (!(error instanceof Reconnect))
      throw new Pause('Disconnected here. Remote sign-out could not be verified. Revoke Studio in your provider settings.')
  }
}

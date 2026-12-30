import {randomUUID} from 'node:crypto'
import { drive, reconcileDriveWrites } from '../web/sync/direct/drive'
import { huggingface } from '../web/sync/direct/huggingface'
import { Pause, Reconnect, Retry } from '../web/sync/direct/transport'
import { signInWait } from '../web/sync/direct/retry'
import { newCode } from '../web/sync/private'
import type {Login, Provider, Vault} from './vault'

const gateway='https://auth.openstudio.org.in'
const loginError='Sign in again. This device has no usable grant.'
export async function grant(provider:Provider,account:Login,op:'start'|'token'|'disconnect',renew=false) {
  const reply=await fetch(gateway+'/v1/'+op,{
    method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(18000),
    headers:{'Content-Type':'application/json','Origin':'https://desktop.openstudio.invalid','X-OpenStudio-Client':'desktop-v1'},
    body:JSON.stringify({provider,session:account.session,...(renew?{renew:true}:{})})
  }).catch(()=>{throw new Retry('Sign-in service unavailable. Check your connection.')})
  if(reply.status===401||reply.status===403)throw new Reconnect(loginError)
  if(reply.status===429||reply.status===503)throw new Retry('Private sign-in is unavailable or at its limit. Try again later.',
    signInWait(reply.headers.get('Retry-After'),60000))
  if(!reply.ok)throw new Retry('Sign-in failed. Try again later.')
  if(op==='disconnect'){
    if(reply.status!==204)throw new Pause('Disconnected here. Check access in your provider settings.')
    return
  }
  if(reply.status===202)throw new Pause('Finish the sign-in in your browser, then check again.')
  const result=await reply.json()
  if(op==='start'){
    if(typeof result.url!=='string'||!/^https:\/\/auth\.openstudio\.org\.in\/connect\/[A-Za-z0-9_-]{43}$/.test(result.url)||
       typeof result.code!=='string'||!/^\d{8}$/.test(result.code))throw new Pause('Invalid sign-in link.')
    account.pending={url:result.url,code:result.code,until:Date.now()+600000}
    return
  }
  if(typeof result.accessToken!=='string'||!/^[!-~]{12,8192}$/.test(result.accessToken)||
     !Number.isFinite(result.expiresIn)||result.expiresIn<=0)throw new Pause('Invalid access grant.')
  account.bearer=result.accessToken
  account.expires=Date.now()+Math.min(result.expiresIn,3600)*1000
  delete account.pending
}

export async function start(v:Vault,provider:Provider) {
  const existing=v.state.accounts[provider]
  if(existing && !existing.pending && !existing.reconnect && !existing.verifying)throw new Pause('This account is already connected.')
  if(existing?.pending && existing.pending.until>Date.now())return existing.pending
  // Replace only the capability, never the account key used by links or journals.
  const login:Login={id:existing?.id??randomUUID(),session:newCode(),owner:existing?.owner,verifying:true}
  await grant(provider,login,'start')
  v.state.accounts[provider]=login
  await v.commit()
  if(existing && !existing.reconnect)await grant(provider,existing,'disconnect').catch(()=>{})
  return login.pending
}

export function connect(v:Vault,provider:Provider,login:Login) {
  let active:Promise<string>|undefined
  const refresh=async (renew=false)=>{
    if(!renew && login.bearer && (login.expires??0)>Date.now()+60000)return login.bearer
    await grant(provider,login,'token',renew)
    if(!login.bearer)throw new Reconnect(loginError)
    await v.commit()
    return login.bearer
  }
  const token=(renew=false)=>active??=refresh(renew).finally(()=>{active=undefined})
  if(provider==='huggingface')return huggingface(token)
  return drive(token,undefined,async(scope,seen,add)=>{
    const rows=v.state.writes
    const before=rows[scope]??[]
    const {next,selected}=reconcileDriveWrites(before,seen,add)
    if(add||before.length!==next.length){
      if(next.length)rows[scope]=next
      else delete rows[scope]
      await v.commit()
    }
    return selected
  })
}

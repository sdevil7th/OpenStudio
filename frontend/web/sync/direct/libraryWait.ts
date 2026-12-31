import type {Authorization} from './auth'
import {Retry} from './transport'
import {cloudHold} from './retry'

// Only explicit remote failures carry a provider delay. A typing error in a
// recovery code is recoverable immediately, as is a cancelled download.
export class ProviderRetry extends Retry {}
type Deadline={id:string; end:number}
const live=new Map<Authorization['provider'],Deadline>()
// Multiple reads can overlap. A response from a retired login must never
// replace the current login's deadline, including the copy used on reload.
const reader=new Map<Authorization['provider'],string>()
const key=(auth:Authorization)=>'openstudio.library-wait.'+auth.provider

// A library read has no project grant yet. Keep only the random local login
// identity and a deadline, never a destination, key or error payload. An
// in-memory monotonic deadline survives panel changes and wall clock jumps.
export function libraryWait(auth:Authorization){
  const now=performance.now()
  const current=live.get(auth.provider)
  if(current?.id===auth.id)return Math.max(0,Math.ceil(current.end-now))
  try{
    const saved=JSON.parse(sessionStorage.getItem(key(auth))??'null')
    if(saved?.id===auth.id&&Number.isSafeInteger(saved.until)){
      const left=Math.min(86400000,Math.max(0,saved.until-Date.now()))
      live.set(auth.provider,{id:auth.id,end:now+left})
      return left
    }
  }catch{/* Session storage may be unavailable. */}
  return 0
}

export async function libraryRead<T>(auth:Authorization,read:()=>Promise<T>,refresh:()=>void){
  if(libraryWait(auth))throw Error('Storage requested a pause. Try again later.')
  reader.set(auth.provider,auth.id)
  try{return await read()}
  catch(error){
    if(error instanceof ProviderRetry){
      if(reader.get(auth.provider)!==auth.id)throw Error('The storage account changed. Refresh the project list.')
      const wall=Date.now()
      const hold=cloudHold({delay:error.delayMs},wall)
      if(hold.kind==='wait'){
        const left=Math.max(hold.until-wall,libraryWait(auth))
        live.set(auth.provider,{id:auth.id,end:performance.now()+left})
        try{sessionStorage.setItem(key(auth),JSON.stringify({id:auth.id,until:wall+left}))}
        catch{/* The in-memory guard still applies. */}
        refresh()
        throw Error('Storage requested a pause. Try again when the pause ends.')
      }
    }
    throw error
  }
}

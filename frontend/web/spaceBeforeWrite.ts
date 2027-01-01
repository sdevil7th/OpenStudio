import {readWithDeadline} from './readWithDeadline'

// Unsupported and denied estimates are advisory. An estimate which never
// returns must not start a recording or enqueue another job after retry.
export async function spaceBeforeWrite(timeoutMessage:string,signal?:AbortSignal) {
  signal?.throwIfAborted()
  if(!navigator.storage?.estimate)return
  return readWithDeadline(()=>navigator.storage.estimate().catch(()=>undefined),5000,
    ()=>Error('Storage check timed out. '+timeoutMessage),signal)
}

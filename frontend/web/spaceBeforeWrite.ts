// Some browsers expose StorageManager but never settle the estimate. An
// unavailable estimate is advisory. A timeout must never start a late take
// or enqueue a second job after the user retries.
export async function spaceBeforeWrite(timeoutMessage:string,signal?:AbortSignal) {
  signal?.throwIfAborted()
  if(!navigator.storage?.estimate)return
  const started=performance.now(), wall=Date.now()
  const expired=()=>Error('Storage check timed out. '+timeoutMessage)
  let timer:ReturnType<typeof setTimeout>|undefined
  let abort:(()=>void)|undefined
  try {
    const deadline=new Promise<never>((_,reject)=>{
      abort=()=>reject(signal?.reason)
      signal?.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>reject(expired()),5000)
    })
    const result=await Promise.race([deadline,navigator.storage.estimate().catch(()=>undefined)])
    signal?.throwIfAborted()
    if(Math.max(performance.now()-started,Date.now()-wall)>=5000)throw expired()
    return result
  } finally {
    clearTimeout(timer)
    if(abort)signal?.removeEventListener('abort',abort)
  }
}

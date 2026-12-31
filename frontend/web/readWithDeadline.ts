// Use only for reads and prompts. An operation that writes data must settle
// or abort its transaction before callers are allowed to retry it.
export async function readWithDeadline<T>(
  read:()=>Promise<T>, timeoutMs:number, expired:()=>Error, signal?:AbortSignal,
):Promise<T> {
  signal?.throwIfAborted()
  const started=performance.now(), wall=Date.now()
  let timer:ReturnType<typeof setTimeout>|undefined
  let abort:(()=>void)|undefined
  try {
    // Call synchronously so permission requests keep the user gesture.
    const task=read()
    const deadline=new Promise<never>((_,reject)=>{
      abort=()=>reject(signal?.reason)
      signal?.addEventListener('abort',abort,{once:true})
      if(signal?.aborted)abort()
      timer=setTimeout(()=>reject(expired()),timeoutMs)
    })
    const result=await Promise.race([deadline,task])
    signal?.throwIfAborted()
    // After suspension the late result may run before the overdue timer.
    if(Math.max(performance.now()-started,Date.now()-wall)>=timeoutMs)throw expired()
    return result
  } finally {
    clearTimeout(timer)
    if(abort)signal?.removeEventListener('abort',abort)
  }
}

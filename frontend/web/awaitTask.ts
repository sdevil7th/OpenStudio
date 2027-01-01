// Detach a caller waiting on a read or browser prompt that cannot be
// interrupted. Consume late settlement without publishing the result.
// Never detach a write or a transaction that can still change user data.
export function awaitTask<T>(task:Promise<T>,signal:AbortSignal):Promise<T> {
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted) abort()
    Promise.resolve(task).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
  })
}

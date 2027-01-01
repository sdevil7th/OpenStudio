// One immutable module is shared across transports and offline jobs. Retiring
// one waiter must not cancel an unrelated render. A stuck or abandoned load
// must never poison the next attempt, even when a platform ignores abort.
export function mixerLoader(url:string,deadline=15000) {
  let module:WebAssembly.Module|undefined
  let pending:ReturnType<typeof start>|undefined
  function start() {
    const controller=new AbortController()
    const {signal}=controller
    const timeout=setTimeout(()=>controller.abort(Error('Audio engine took too long to load. Try again.')),deadline)
    const interrupted=new Promise<never>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    })
    const compile=async()=>{
      const response=await fetch(url,{signal})
      if(!response.ok)throw Error('The audio engine is unavailable.')
      const data=await response.arrayBuffer()
      signal.throwIfAborted()
      return WebAssembly.compile(data)
    }
    const promise=Promise.race([compile(),interrupted]).then(result=>{
      signal.throwIfAborted()
      module=result
      return result
    }).finally(()=>{
      clearTimeout(timeout)
      if(pending?.controller===controller)pending=undefined
    })
    return {controller,promise,users:0}
  }
  return async function load(signal?:AbortSignal) {
    signal?.throwIfAborted()
    if(module)return module
    const task=pending??=start()
    task.users++
    let cancel:(()=>void)|undefined
    try {
      if(!signal)return await task.promise
      const stopped=new Promise<never>((_,reject)=>{
        cancel=()=>reject(signal.reason)
        signal.addEventListener('abort',cancel,{once:true})
      })
      return await Promise.race([task.promise,stopped])
    } finally {
      if(cancel)signal?.removeEventListener('abort',cancel)
      if(--task.users===0 && pending===task) {
        pending=undefined
        task.controller.abort()
      }
    }
  }
}

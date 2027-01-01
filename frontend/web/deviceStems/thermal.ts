// A single foreground separation owns the port. Wait only after the GPU
// queue drains so an idle period actually lets the device cool down.
interface HeatBridge {
  onmessage:((event:{data:string})=>void)|null
  postMessage(message:string):void
}
export const heatBridge=()=>(globalThis as typeof globalThis & {OpenStudioHeat?:HeatBridge}).OpenStudioHeat

let next=0
export function coolingDelay(port:HeatBridge,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted()
    const id=String(++next)
    const stop=()=>finish(signal.reason)
    const unavailable=()=>finish(Error('Could not check phone temperature. Keep Studio visible and retry.'))
    let timer=setTimeout(unavailable,5000)
    function finish(error?:unknown){
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      port.onmessage=null
      if(error)reject(error)
      else resolve()
    }
    signal.addEventListener('abort',stop,{once:true})
    port.onmessage=event=>{
      if(!event.data.startsWith(id+':'))return
      const data=event.data.slice(id.length+1)
      port.onmessage=null
      clearTimeout(timer)
      if(data==='0')finish()
      else if(data==='1')timer=setTimeout(finish,1200)
      else if(/^[2-6]$/.test(data))finish(Error('Phone too warm. Let it cool before retrying. Completed windows stay in this panel.'))
      else unavailable()
    }
    try{port.postMessage(id)}catch{unavailable()}
  })
}

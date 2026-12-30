import { useEffect, useState } from 'react'
import {inspectAiff} from './aiff'
import {inspectWav} from './inspectWav'

// Inspect only the prepared object, on user request. No playback, re-render,
// microphone access or transfer to a remote decoder. Dispose at metadata.
export function InspectFile({file}:{file:File}) {
  const [inspect,start]=useState(false)
  const [message,report]=useState('')
  useEffect(()=>{
    if(!inspect) return
    let retired=false
    let close:undefined|(()=>void)
    function finish(text:string) {
      if(retired)return
      report(text)
      start(false)
    }
    const failed=()=>finish('Metadata unavailable here. Check the saved file in a local player.')
    const timeout=setTimeout(failed,8000)
    try {
      if(file.name.toLowerCase().endsWith('.wav')){
        void inspectWav(file).then(finish).catch(()=>finish('WAV header or length did not match the prepared file. Prepare the mix again.'))
      }else if(file.name.toLowerCase().endsWith('.aiff')){
        void inspectAiff(file).then(finish).catch(()=>finish('AIFF header or length did not match the prepared file. Prepare the mix again.'))
      }else if(file.type==='image/png'){
        void createImageBitmap(file).then(image=>{
          const size=image.width+' × '+image.height
          image.close()
          finish('Cover · '+size)
        }).catch(failed)
      }else{
        const video=file.type==='video/mp4'
        const source=document.createElement(video?'video':'audio')
        const url=URL.createObjectURL(file)
        close=()=>{
          source.onloadedmetadata=source.onerror=null
          source.removeAttribute('src')
          source.load()
          URL.revokeObjectURL(url)
        }
        source.preload='metadata'
        source.onloadedmetadata=()=>{
          if(!Number.isFinite(source.duration)||source.duration<=0) { failed(); return }
          let info='Duration · '+source.duration.toFixed(3)+' s'
          if(source instanceof HTMLVideoElement) {
            if(!source.videoWidth||!source.videoHeight) { failed(); return }
            info+=' · '+source.videoWidth+' × '+source.videoHeight
          }
          finish(info)
        }
        source.onerror=failed
        source.src=url
      }
    }catch{failed()}
    return ()=>{retired=true;clearTimeout(timeout);close?.()}
  },[inspect,file])
  return <>
    <button className="action secondary" disabled={inspect} onClick={()=>{report('');start(true)}}>
      {inspect?'Checking on this device…':'Inspect prepared file'}
    </button>
    {message&&<p aria-live="polite">{message}</p>}
  </>
}

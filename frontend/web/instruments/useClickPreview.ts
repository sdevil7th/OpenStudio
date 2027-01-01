import {useCallback,useLayoutEffect,useRef} from 'react'

export type ClickPreview={loading:boolean;duration:number}

// Switches and screen readers can activate a button without a corresponding
// down/up pair. On Play give that one contact time to sound, even if the
// worklet is starting. Grid and recorder taps retain their own short timing.
export function useClickPreview(preview?:ClickPreview) {
  const pending=useRef<()=>void>(undefined)
  const timer=useRef<number>(undefined)
  const end=useCallback(()=>{
    window.clearTimeout(timer.current)
    timer.current=undefined
    const release=pending.current
    pending.current=undefined
    release?.()
  },[])
  const duration=preview?.duration
  const loading=preview?.loading
  useLayoutEffect(()=>{
    if(pending.current && !loading && timer.current===undefined)
      timer.current=window.setTimeout(end,duration)
  },[loading,duration,end])
  useLayoutEffect(()=>end,[end])
  function activate(start:()=>void,lift:()=>void) {
    end()
    start()
    if(!preview) { lift();return }
    pending.current=lift
    if(!loading)timer.current=window.setTimeout(end,duration)
  }
  return {activate,end}
}

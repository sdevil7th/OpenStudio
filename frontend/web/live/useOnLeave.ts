import {useEffectEvent,useLayoutEffect} from 'react'

export function useOnLeave(action:()=>void) {
  const leave=useEffectEvent(action)
  useLayoutEffect(()=>{
    const hide=()=>{if(document.hidden)leave()}
    const exit=()=>leave()
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',exit)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',exit)
    }
  },[])
}

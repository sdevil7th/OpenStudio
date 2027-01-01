import type { PointerProfile } from './pointer'
import type { WheelSubtarget } from '../../src/utils/wheelGestureResolver'

interface Actions {
  pointer: PointerProfile
  resizeTracks(direction: number): void
  zoom(amount: number, clientX: number): void
  waveform(track: string, amount: number): void
}

// Scope the desktop wheel adapter to the arrangement. Dialogs, unrelated
// browser zoom and a single finger scrolling the session remain native.
export function installTimelineWheel(element:HTMLElement, current:()=>Actions | undefined) {
  let physicalControl = false, gestureScale = 0
  let zoom = 0, x = 0, tick = 0
  let accumulated = 0, lastHeight = -Infinity
  function flush() {
    cancelAnimationFrame(tick)
    tick = 0
    if (zoom) current()?.zoom(zoom, x)
    zoom = 0
  }
  function schedule(delta:number, clientX:number) {
    if (!delta) return
    zoom += delta
    x = clientX
    if (!tick) tick = requestAnimationFrame(flush)
  }
  function keys(event: KeyboardEvent) { physicalControl = event.ctrlKey }
  function reset() {
    physicalControl = false
    zoom = gestureScale = accumulated = 0
    cancelAnimationFrame(tick)
    tick = 0
  }
  function wheel(event: WheelEvent) {
    const target = event.target
    if (event.defaultPrevented || !(target instanceof Element) || target.closest('input,select,textarea')) return
    const actions = current()
    if (!actions) return
    const area:WheelSubtarget = target.closest('.track-head') ? 'sidebar' : target.closest('.ruler') ? 'ruler'
      : target.closest('.audio-clip') ? 'clip' : target.closest('.track-content') ? 'track' : 'content'
    // Mirror the desktop raw Ctrl+wheel pinch classification. Never treat
    // physical Ctrl, wheel notches or multi-modifier chords as magnification.
    const pinch = !physicalControl && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      && event.deltaMode === 0 && !event.deltaX && Math.abs(event.deltaY)<50
    if (pinch && gestureScale) { event.preventDefault(); return }
    const packet = pinch ? {openStudioPinch:true,deltaY:event.deltaY,ctrlKey:true} : event
    const gesture = actions.pointer.wheel(packet, area, element.clientHeight)
    const {operation, amount} = gesture
    if (operation==='native-scroll') return
    if (gesture.preventDefault) event.preventDefault()
    if (gesture.stopPropagation) event.stopPropagation()
    if (!amount) return
    if (operation==='zoom' && gesture.target==='timeline') schedule(amount,event.clientX)
    else if (operation==='resize' && gesture.target==='track-height') {
      if (event.timeStamp-lastHeight>220 || Math.sign(accumulated)!==Math.sign(amount)) accumulated=0
      lastHeight=event.timeStamp
      accumulated+=amount
      if (gesture.device.device==='mouse' || Math.abs(accumulated)>=28) {
        actions.resizeTracks(amount>0?-1:1)
        accumulated=0
      }
    } else if (operation==='zoom' && (gesture.target==='waveform-amplitude' || gesture.target==='waveform-scale')) {
      const id=target.closest<HTMLElement>('[data-wave-track]')?.dataset.waveTrack
      if (id) actions.waveform(id,amount)
    } else if (operation==='scroll' || operation==='pan') {
      flush()
      if (gesture.axis==='horizontal') {
        element.scrollLeft += amount
        if (gesture.ruleId==='trackpad.pan') element.scrollTop += gesture.delta.y
      } else element.scrollTop += amount
    }
  }
  function gesture(event: Event) {
    const {scale,clientX} = event as Event & {scale:number; clientX?:number}
    if (event.type==='gestureend') { gestureScale=0; return }
    if (!current() || !(event.target instanceof Element) || !event.target.closest('.ruler,.track-content')) return
    event.preventDefault()
    if (!Number.isFinite(scale) || scale<=0) return
    if (event.type==='gesturechange' && gestureScale>0) {
      const rect=element.getBoundingClientRect()
      schedule(-Math.log(scale/gestureScale)/.0015, clientX ?? rect.left + rect.width/2)
    }
    gestureScale=scale
  }
  const names = ['gesturestart','gesturechange','gestureend']
  window.addEventListener('keydown',keys,true)
  window.addEventListener('keyup',keys,true)
  window.addEventListener('blur',reset)
  element.addEventListener('wheel',wheel,{passive:false})
  for (const name of names) element.addEventListener(name,gesture,{passive:false})
  return ()=>{
    reset()
    window.removeEventListener('keydown',keys,true)
    window.removeEventListener('keyup',keys,true)
    window.removeEventListener('blur',reset)
    element.removeEventListener('wheel',wheel)
    for (const name of names) element.removeEventListener(name,gesture)
  }
}

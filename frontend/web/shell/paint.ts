import {useLayoutEffect, useRef, type PointerEvent, type RefObject} from 'react'
import {end, RATE, type Session, type Track} from '../session'
import type {EdgeScroll} from './edgeScroll'
import {gridFrame, type Grid} from './grid'
import {laneArea, subtractArea, type RazorArea} from './razor'

export interface PaintControls {
  painting?:'paint'|'subtract'
  painted(areas:RazorArea[]):void
  paintFailure(error:unknown):void
  doc:Session
  areas?:readonly RazorArea[]
  busy:boolean
  scale:number
  grid:Grid
}
interface Stroke {
  id:number
  from:number
  x:number
  y:number
  overlay:HTMLElement
  mark:HTMLElement
  moved:boolean
}

// Use a separate input plane only while the user explicitly arms painting.
// Dragging stages marks. Audio never changes until a command is confirmed.
export function useRazorPaint(p:PaintControls,edge:EdgeScroll,scroll:RefObject<HTMLDivElement|null>) {
  const active=useRef<Stroke|null>(null)
  const duration=p.painting?end(p.doc):0
  function cancel() {
    const stroke=active.current
    if(!stroke)return
    edge.stop(stroke.id)
    stroke.mark.hidden=true
    active.current=null
  }
  useLayoutEffect(()=>cancel,[p.painting,p.doc,p.scale,p.grid.snap,p.grid.division,p.busy,p.areas])
  useLayoutEffect(()=>{
    if(!p.painting)return
    window.addEventListener('blur',cancel)
    window.addEventListener('resize',cancel)
    document.addEventListener('visibilitychange',cancel)
    return ()=>{
      window.removeEventListener('blur',cancel)
      window.removeEventListener('resize',cancel)
      document.removeEventListener('visibilitychange',cancel)
    }
  },[p.painting])
  function frame(x:number) {
    return Math.min(duration,gridFrame(Math.max(0,x)*RATE/p.scale,p.grid))
  }
  function paint(id:number,x:number,y:number) {
    const d=active.current, viewport=scroll.current
    if(!d || id!==d.id || !viewport)return
    const bounds=d.overlay.getBoundingClientRect()
    const left=bounds.left+viewport.scrollLeft
    const right=viewport.getBoundingClientRect().left+viewport.clientWidth
    const dx=Math.abs(edge.world(x)-d.x),dy=Math.abs(y-d.y)
    if(!d.moved && dy>dx && dy>=8)return cancel()
    if(!d.moved && dx<4)return
    d.moved=true
    const target=frame(Math.max(left,Math.min(right,x))-bounds.left)
    const from=Math.min(d.from,target),to=Math.max(d.from,target)
    d.mark.hidden=from===to
    d.mark.style.left=(from*p.scale/RATE)+'px'
    d.mark.style.width=((to-from)*p.scale/RATE)+'px'
    return {span:{from,to},canScroll:x>=left&&x<right}
  }
  function stop(e:PointerEvent) {
    if(active.current?.id===e.pointerId)cancel()
  }
  function handlers(track:Track,lane:number,busyGesture:()=>boolean) {
    return {
      onPointerDown(e:PointerEvent<HTMLElement>) {
        if(p.busy || !p.painting || !e.isPrimary || e.button!==0 || active.current || busyGesture())return
        const overlay=e.currentTarget, mark=overlay.firstElementChild
        if(!(mark instanceof HTMLElement))return
        overlay.setPointerCapture(e.pointerId)
        active.current={id:e.pointerId,from:frame(e.clientX-overlay.getBoundingClientRect().left),
          x:edge.world(e.clientX),y:e.clientY,overlay,mark,moved:false}
      },
      onPointerMove({pointerId,clientX,clientY}:PointerEvent) {
        if(active.current?.id!==pointerId)return
        const advance=()=>paint(pointerId,clientX,clientY)
        if(advance()?.canScroll)edge.move(pointerId,clientX,advance)
        else edge.stop(pointerId)
      },
      onPointerUp(e:PointerEvent) {
        const next=paint(e.pointerId,e.clientX,e.clientY)
        stop(e)
        if(!next || p.busy || !p.painting)return
        try {
          const areas=p.areas??[]
          const area=laneArea(p.doc,track,lane,next.span)
          if(p.painting==='subtract') {
            p.painted(subtractArea(p.doc.tracks,areas,area))
            return
          }
          if(areas.length>=32)throw Error('Remove a razor area before adding another.')
          if(areas.some(a=>a.from===area.from && a.to===area.to && area.ids.every(id=>a.ids.includes(id))))
            throw Error('This part of the lane is already marked.')
          p.painted([...areas,area])
        } catch(error) { p.paintFailure(error) }
      },
      onLostPointerCapture:stop,
      onPointerCancel:stop,
    }
  }
  return {handlers,active,cancel}
}

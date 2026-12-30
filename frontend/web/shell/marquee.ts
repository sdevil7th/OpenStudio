import {useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject} from 'react'
import type {Session} from '../session'
import type {EdgeScroll} from './edgeScroll'
import type {PointerProfile} from './pointer'

interface Rect {left:number;top:number;right:number;bottom:number}
type Item = Rect & { id:string }

export function marqueeSelection(box:Rect, items:Iterable<Item>, previous?:ReadonlySet<string>) {
  const ids=new Set<string>()
  for(const c of items) {
    // Include partially visible clips, but not an edge shared with the next clip or lane.
    if(previous?.has(c.id) || c.left<box.right && box.left<c.right && c.top<box.bottom && box.top<c.bottom)
      ids.add(c.id)
  }
  return [...ids]
}

interface Controls {
  pointer:PointerProfile
  selectedIds:Set<string>
  selectClips(ids:string[]):void
  doc:Session
  busy:boolean
  linked:boolean
  scale:number
  folded:string[]
  enlargement?:number
  areas?:readonly unknown[]
  drawRange?:boolean
}

interface Drag {
  id:number
  lanes:HTMLElement
  fromX:number
  fromY:number
  append:boolean
  moved:boolean
}

type ElementRef=RefObject<HTMLDivElement|null>

export function useMarquee(p:Controls, edge:EdgeScroll, clip:RefObject<unknown>,
  scroll:ElementRef, ruler:ElementRef, stack:ElementRef) {
  const active=useRef<Drag|null>(null)
  const box=useRef<HTMLDivElement>(null)
  const skip=useRef(false)
  const disabled=p.busy || !!p.areas?.length || !!p.drawRange
  function cancel() {
    const drag=active.current
    if(!drag)return
    edge.stop(drag.id)
    if(box.current)box.current.hidden=true
    active.current=null
    skip.current=true
  }
  useLayoutEffect(()=>cancel,[p.doc,p.selectedIds,p.pointer,p.linked,p.scale,p.folded,p.enlargement,disabled])
  useLayoutEffect(()=>{
    function escape(e:KeyboardEvent) {
      if(!active.current || e.key!=='Escape')return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',cancel)
    window.addEventListener('resize',cancel)
    return ()=>{
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',cancel)
      window.removeEventListener('resize',cancel)
    }
  },[])
  function position(id:number,x:number,y:number) {
    const d=active.current
    if(!d || d.id!==id || !box.current)return
    const viewport=scroll.current,bar=ruler.current,head=stack.current
    if(!viewport || !bar || !head)return
    const r=d.lanes.getBoundingClientRect(), bounds=viewport.getBoundingClientRect()
    // The sticky rail and ruler hide scrolled clips. Clamp only the moving
    // corner to the visible data area so scrolling retains the origin.
    const start=bar.getBoundingClientRect().left+viewport.scrollLeft
    const toX=Math.max(start,Math.min(bounds.left+viewport.clientWidth,x))-r.left
    const toY=Math.max(head.getBoundingClientRect().bottom,Math.min(bounds.top+viewport.clientHeight,y))-r.top
    const width=Math.abs(toX-d.fromX), height=Math.abs(toY-d.fromY)
    if(!d.moved && Math.max(width,height)<4)return
    d.moved=true
    const left=Math.min(d.fromX,toX), top=Math.min(d.fromY,toY)
    // One overlay owns paint during the drag. Read rendered clip geometry
    // only on release so row heights and overlapping take lanes are exact.
    Object.assign(box.current.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'})
    box.current.hidden=false
    return {left:r.left+left,top:r.top+top,right:r.left+left+width,bottom:r.top+top+height,
      canScroll:x>=start && x<bounds.left+viewport.clientWidth}
  }
  function end(e:PointerEvent) {
    if(active.current?.id===e.pointerId)cancel()
  }
  const dragging={get current(){return active.current || clip.current}}
  function handlers(busyGesture:()=>boolean, locate:(x:number)=>void) {
    return {
      onPointerDown(e:PointerEvent) {
        if(dragging.current || !e.isPrimary || e.button!==0)return
        skip.current=false
        if(disabled || busyGesture() || !['mouse','pen'].includes(e.pointerType) ||
          e.target instanceof Element && e.target.closest('.audio-clip'))return
        const lanes=e.currentTarget.closest<HTMLElement>('.lanes')
        if(!lanes)return
        const r=lanes.getBoundingClientRect()
        e.currentTarget.setPointerCapture(e.pointerId)
        active.current={id:e.pointerId,lanes,fromX:e.clientX-r.left,fromY:e.clientY-r.top,
          moved:false,append:p.pointer.extend(e.nativeEvent)}
      },
      onPointerMove({pointerId,clientX,clientY}:PointerEvent) {
        if(active.current?.id!==pointerId)return
        const advance=()=>position(pointerId,clientX,clientY)
        if(advance()?.canScroll)edge.move(pointerId,clientX,advance)
        else edge.stop(pointerId)
      },
      onPointerUp(e:PointerEvent) {
        const d=active.current
        if(!d || d.id!==e.pointerId)return
        const area=position(e.pointerId,e.clientX,e.clientY)
        cancel()
        if(!area){skip.current=false;return}
        // The locked desktop print intentionally has no marquee ID.
        const clips=d.lanes.querySelectorAll<HTMLElement>('[data-marquee-id]')
        const items=Array.from(clips,c=>{
          const {left,top,right,bottom}=c.getBoundingClientRect()
          return {id:c.dataset.marqueeId!,left,top,right,bottom}
        })
        p.selectClips(marqueeSelection(area,items,d.append?p.selectedIds:undefined))
      },
      onPointerCancel:end,
      onLostPointerCapture:end,
      onClick(e:MouseEvent) {
        if(!skip.current)locate(e.clientX)
        skip.current=false
      }
    }
  }
  return {active,box,dragging,cancel,handlers}
}

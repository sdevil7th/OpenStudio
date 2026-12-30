import {useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent} from 'react'
import {clipLanes} from '../clipLanes'
import {clock} from '../session'
import type {Span} from '../stream/range'
import type {Grid} from './grid'
import {swipeRange, type Piece, type Handoff} from './playlist'

interface Props {
  label:string
  revision:Piece[]
  pieces:Piece[]
  view:Span
  grid:Grid
  cuts?:Handoff[]
  selected?:Span
  playing:boolean
  disabled:boolean
  pick(piece:Piece):void
  swipe?(span:Span):void
}

interface Gesture {
  id:number
  x:number
  y:number
  left:number
  width:number
  moved:boolean
  dispose():void
}

export function TakeLane({label,revision,pieces,view,grid,cuts,selected,playing,disabled,pick,swipe}:Props) {
  const pending=useRef<Gesture|null>(null)
  const skip=useRef(false)
  const mark=useRef<HTMLSpanElement>(null)
  const length=view.to-view.from
  const left=(frame:number)=>100*(frame-view.from)/length+'%'
  function geometry(span:Span) {
    const lo=Math.max(span.from,view.from),hi=Math.min(span.to,view.to)
    return lo>=hi ? undefined : {left:left(lo),width:100*(hi-lo)/length+'%'}
  }
  const range=selected && geometry(selected)
  const {lanes,count}=useMemo(()=>clipLanes(pieces.map(p=>({start:p.from,length:p.to-p.from}))),[pieces])
  function escape(e:KeyboardEvent) {
    if(e.key!=='Escape' || !pending.current)return
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }
  function second(e:globalThis.PointerEvent) {
    if(pending.current?.id!==e.pointerId)cancel()
  }
  function cancel() {
    if(!pending.current)return
    pending.current.dispose()
    pending.current=null
    skip.current=true
    if(mark.current)mark.current.hidden=true
  }
  useLayoutEffect(()=>cancel,[revision,pieces,disabled,view.from,view.to,grid])
  function down(e:PointerEvent) {
    if(disabled || !swipe || !e.isPrimary || e.button!==0 || pending.current)return
    skip.current=false
    const {left,width}=e.currentTarget.getBoundingClientRect()
    if(!width || !(e.target instanceof Element))return
    // Capture the original button so a stationary tap still picks its clip.
    e.target.setPointerCapture(e.pointerId)
    pending.current={id:e.pointerId,x:e.clientX,y:e.clientY,left,width,moved:false,dispose(){
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('pointerdown',second,true)
      window.removeEventListener('blur',cancel)
      window.removeEventListener('resize',cancel)
      document.removeEventListener('visibilitychange',cancel)
    }}
    window.addEventListener('keydown',escape,true)
    window.addEventListener('pointerdown',second,true)
    window.addEventListener('blur',cancel)
    window.addEventListener('resize',cancel)
    document.addEventListener('visibilitychange',cancel)
  }
  function move(e:PointerEvent) {
    const drag=pending.current
    if(!drag || drag.id!==e.pointerId)return
    const dx=Math.abs(e.clientX-drag.x),dy=Math.abs(e.clientY-drag.y)
    if(!drag.moved && dy>=8 && dy>dx)return cancel()
    if(!drag.moved && dx<8)return
    drag.moved=true
    const span=swipeRange(view,grid,(drag.x-drag.left)/drag.width,(e.clientX-drag.left)/drag.width)
    const overlay=geometry(span)
    if(mark.current) {
      mark.current.hidden=!overlay
      if(overlay)Object.assign(mark.current.style,overlay)
    }
    return span
  }
  function up(e:PointerEvent) {
    if(pending.current?.id!==e.pointerId)return
    const span=move(e)
    if(!pending.current)return
    cancel()
    if(span)swipe?.(span)
    else skip.current=false
  }
  function stop(e:PointerEvent) {
    if(pending.current?.id===e.pointerId)cancel()
  }
  function click(e:MouseEvent,item:Piece) {
    if(!skip.current || !e.detail)pick(item)
    skip.current=false
  }
  return <div className="comp-lane" role="group" aria-label={label}
    style={{minHeight:'calc('+count+' * var(--touch))'}} data-swipe={swipe && !disabled || undefined}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={stop} onLostPointerCapture={stop}>
    {pieces.map((item,i)=>{
      const rect=geometry(item)
      return rect && <button key={item.source.id+':'+item.from} disabled={disabled} className="comp-piece"
        aria-label={label+' · '+item.track.name+' · '+clock(item.from)+' – '+clock(item.to)+(count>1?' · Lane '+(lanes[i]+1):'')}
        style={{...rect,top:100*lanes[i]/count+'%',height:100/count+'%',borderTopColor:item.track.color}}
        onClick={e=>click(e,item)}>{item.track.name}</button>
    })}
    {range && <span style={range}/>}
    {cuts?.map(c=>{
      const rect=geometry(c)
      return rect && <span className="comp-crossing" key={c.at} style={rect}/>
    })}
    {swipe && <span hidden ref={mark} className="comp-swipe"/>}
    {playing && <i style={{left:'var(--comp-cursor)'}}/>}
  </div>
}

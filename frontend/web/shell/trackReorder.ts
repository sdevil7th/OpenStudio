import {useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react'
import type {Session} from '../session'

type Move={destination:string;move:'before'|'after'}
type Drag={id:number;source:string;list:HTMLElement;y:number;x:number;start:number;moved:boolean;frame?:number}

export function useTrackReorder(doc:Session,busy:boolean,run:(move:Move,ids:string[])=>void,choose:(id:string)=>void) {
  const active=useRef<Drag|null>(null)
  const skip=useRef(false)
  const [preview,mark]=useState<Move>()
  function cancel() {
    const drag=active.current
    if(!drag)return
    if(drag.frame!==undefined)cancelAnimationFrame(drag.frame)
    active.current=null
    skip.current=true
    mark(undefined)
  }
  useLayoutEffect(()=>cancel,[doc,busy])
  useLayoutEffect(()=>{
    // Pointer capture belongs to the first touch only. A simultaneous
    // second contact on another control must cancel, never commit the drag.
    let interrupted=false
    function contact(e:globalThis.PointerEvent) {
      interrupted=!!active.current && active.current.id!==e.pointerId
      if(!interrupted)return
      cancel()
      e.preventDefault()
      e.stopPropagation()
    }
    function click(e:MouseEvent) {
      if(!interrupted||!e.detail)return
      e.preventDefault()
      e.stopPropagation()
    }
    function escape(e:globalThis.KeyboardEvent) {
      if(!active.current||e.key!=='Escape')return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('pointerdown',contact,true)
    window.addEventListener('click',click,true)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',cancel)
    document.addEventListener('visibilitychange',cancel)
    return ()=>{
      window.removeEventListener('pointerdown',contact,true)
      window.removeEventListener('click',click,true)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',cancel)
      document.removeEventListener('visibilitychange',cancel)
    }
  },[])
  function position(d:Drag):Move|undefined {
    const item=document.elementFromPoint(d.x,d.y)?.closest<HTMLElement>('[data-reorder-row]')
    const destination=item?.dataset.reorderRow
    if(!item||!destination||destination===d.source||destination===doc.desktop?.trackId||!d.list.contains(item))return
    const {top,height}=item.getBoundingClientRect()
    return {destination,move:d.y<top+height/2?'before':'after'}
  }
  function update(d:Drag) {
    if(active.current!==d)return
    const next=position(d)
    mark(last=>last?.move===next?.move&&last?.destination===next?.destination?last:next)
    const {left,right,top,bottom}=d.list.getBoundingClientRect()
    if(d.x<left || d.x>=right || d.y<top || d.y>=bottom)return
    const velocity=d.y<top+24?-1:d.y>=bottom-24?1:0
    if(!velocity || d.frame!==undefined)return
    const now=performance.now()
    d.frame=requestAnimationFrame(time=>{
      d.frame=undefined
      if(active.current!==d)return
      const before=d.list.scrollTop
      d.list.scrollTop+=velocity*Math.max(1,Math.min(40,time-now)*.25)
      if(before!==d.list.scrollTop)update(d)
    })
  }
  function stop(e:PointerEvent) {
    if(e.pointerId===active.current?.id)cancel()
  }
  function handlers(source:string,index:number) {
    return {
      onPointerDown(e:PointerEvent<HTMLElement>) {
        const list=e.currentTarget.closest<HTMLElement>('[data-reorder-list]')
        if(!list||busy||!e.isPrimary||e.button!==0||active.current)return
        skip.current=false
        e.currentTarget.setPointerCapture(e.pointerId)
        active.current={id:e.pointerId,source,list,x:e.clientX,y:e.clientY,start:e.clientY,moved:false}
      },
      onPointerMove(e:PointerEvent) {
        const d=active.current
        if(d?.id!==e.pointerId || !d.moved&&Math.abs(e.clientY-d.start)<5)return
        d.moved=true
        d.x=e.clientX
        d.y=e.clientY
        update(d)
      },
      onPointerUp(e:PointerEvent) {
        const d=active.current
        if(d?.id!==e.pointerId)return
        const target=d.moved&&position({...d,x:e.clientX,y:e.clientY})
        cancel()
        skip.current=d.moved
        if(target&&!busy)run(target,[source])
      },
      onLostPointerCapture:stop,onPointerCancel:stop,
      onKeyDown(e:KeyboardEvent) {
        if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return
        e.preventDefault()
        const up=e.key==='ArrowUp',target=doc.tracks[index+(up?-1:1)]
        if(!busy&&!active.current&&!e.repeat&&target&&target.id!==doc.desktop?.trackId)
          run({move:up?'before':'after',destination:target.id},[source])
      },
      onClick(e:{detail:number}) {
        if(!busy && !active.current && (!skip.current||!e.detail))choose(source)
      },
    }
  }
  return {preview,handlers}
}

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { RATE, type Clip, type Session } from '../session'
import { slipDragDelta, slipWindow } from '../clipTiming'
import type { Snapshot } from '../library'
import { members } from './clipPolicy'
import { gridFrame, type Grid } from './grid'
import type { EdgeScroll } from './edgeScroll'
import type { DragTarget, PointerProfile } from './pointer'

interface Controls extends Snapshot {
  pointer:PointerProfile
  scale:number
  busy:boolean
  grid:Grid
  slipClip(id:string,delta:number):void
  linked:boolean
  selectedIds:Set<string>
  select(id:string,extend:boolean):void
  dragClip(id:string,delta:number,copy:boolean,rowDelta?:DragTarget):void
}

type Slip = {min:number;max:number;offset:number;problem?:string}
type Ghost = { slip?:Slip; ids:Set<string>; delta:number; rowDelta:DragTarget; rows:number; anchor:number; outside:boolean; copy:boolean }
interface Drag extends Ghost {
  clip:Clip
  media:Snapshot['media']
  pointerId:number
  doc:Session
  linked:boolean
  profile:PointerProfile
  previous:string
  x:number
  y:number
  viewport:Element
  horizontal:boolean
  constrain:boolean
  touch:boolean
  axis?:'x'|'y'
  scale:number
  bypass:boolean
  moved:boolean
}

// Only the move grip takes over a finger drag. Touching the clip body
// retains native scrolling and pinch. Nothing enters the command history until pointerup.
export function useClipDrag(p:Controls, edgeScroll:EdgeScroll) {
  const active = useRef<Drag | null>(null)
  const skipClick = useRef(false)
  const [ghost,preview] = useState<Ghost>()
  function cancel() {
    if (active.current) {
      edgeScroll.stop(active.current.pointerId)
      skipClick.current = true
      active.current = null
      preview(undefined)
    }
  }
  useEffect(()=>{
    function escape(e:KeyboardEvent) {
      if (e.key!=='Escape' || !active.current) return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',cancel)
    return ()=>{
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',cancel)
    }
  },[])
  useLayoutEffect(()=>{
    const drag=active.current
    if (drag && (p.busy || drag.doc!==p.doc || drag.media!==p.media || drag.scale!==p.scale || p.pointer!==drag.profile ||
        p.linked!==drag.linked || drag.previous!==[...p.selectedIds].join('|'))) cancel()
  },[p.busy,p.doc,p.media,p.scale,p.pointer,p.linked,p.selectedIds])
  function clipHandlers(clip:Clip, row:number, busyGesture:()=>boolean) {
    function finish(e:PointerEvent) {
      if (active.current?.pointerId===e.pointerId) cancel()
    }
    function update({pointerId,clientX,clientY,shiftKey}:Pick<PointerEvent,'pointerId'|'clientX'|'clientY'|'shiftKey'>) {
      const drag = active.current
      if (!drag || drag.pointerId!==pointerId) return
      if (drag.clip!==clip || p.busy || p.scale!==drag.scale || p.doc!==drag.doc || p.media!==drag.media ||
          p.pointer!==drag.profile || p.linked!==drag.linked || drag.previous!==[...p.selectedIds].join('|')) {
        cancel()
        return
      }
      const offset = edgeScroll.world(clientX)-drag.x
      const dx=Math.abs(offset), dy=Math.abs(clientY-drag.y)
      const threshold=drag.touch?8:4
      if (dx<threshold && (drag.slip || dy<threshold) && !drag.moved) return drag
      if (drag.constrain && !drag.axis) drag.axis=dx>=dy?'x':'y'
      drag.moved=true
      // Pointer capture keeps event.target on the source. One native hit test
      // respects folded rows, layers, sticky headers and scrolling at release.
      const lane=document.elementFromPoint(clientX,clientY)?.closest<HTMLElement>('[data-clip-row],[data-new-clip-row]')
      drag.outside=!lane || !drag.viewport.contains(lane)
      if(drag.slip){
        drag.delta=slipDragDelta(drag.slip,Math.round(offset*RATE/drag.scale))
        return drag
      }
      const create=lane?.hasAttribute('data-new-clip-row')
      if(create && drag.axis==='x') drag.outside=true
      drag.rowDelta=!lane || drag.outside || drag.axis==='x' ? 0 : create ? 'new' : Number(lane.dataset.clipRow)-row
      // A near-vertical transfer must not quantize an off-grid start or
      // activate edge scrolling just because the clip is near the viewport edge.
      drag.horizontal=drag.axis!=='y' && dx>=4
      const raw = drag.clip.start + Math.round(offset*RATE/drag.scale)
      const free = drag.bypass || (p.pointer.id==='studio_one' && shiftKey)
      drag.delta = drag.horizontal ? (free ? raw : gridFrame(raw,p.grid))-drag.clip.start : 0
      return drag
    }
    return {
      onPointerDown(e:PointerEvent) {
        skipClick.current=false
        const touch=e.pointerType==='touch' && e.target instanceof Element && !!e.target.closest('[data-move-grip]')
        if ((!touch && e.pointerType!=='mouse' && e.pointerType!=='pen') || !e.isPrimary || e.button!==0 || p.busy || active.current || busyGesture() ||
            e.target instanceof Element && e.target.closest('.trim-grip')) return
        const mode=touch?'move':p.pointer.drag(e.nativeEvent)
        if (!['move','copy','constrain','bypass_snap','slip'].includes(mode)) return
        const viewport=e.currentTarget.closest('.timeline-scroll')
        if (!viewport) return
        e.currentTarget.setPointerCapture(e.pointerId)
        let ids=p.selectedIds.has(clip.id) ? p.selectedIds :
          new Set(members(p.doc,[clip.id],p.linked).map(c=>c.id))
        let slip:Slip|undefined
        if(mode==='slip'){
          try{
            const bounds=slipWindow(p,p.selectedIds,clip.id,p.linked)
            ids=bounds.ids
            slip={min:bounds.min,max:bounds.max,offset:clip.offset}
          }catch(error){
            slip={min:0,max:0,offset:clip.offset,problem:error instanceof Error?error.message:'Choose an audio clip.'}
          }
        }
        let rows=0,anchor=clip.start
        for(const track of p.doc.tracks) {
          let picked=false
          for(const item of track.clips) if(ids.has(item.id)) {
            picked=true
            anchor=Math.min(anchor,item.start)
          }
          if(picked) rows++
        }
        active.current={rows,anchor,slip,media:p.media,touch,pointerId:e.pointerId,clip,ids,x:edgeScroll.world(e.clientX),scale:p.scale,doc:p.doc,
          previous:[...p.selectedIds].join('|'),profile:p.pointer,linked:p.linked,delta:0,moved:false,
          y:e.clientY,viewport,rowDelta:0,outside:false,horizontal:false,constrain:touch||mode==='constrain',
          copy:mode==='copy',bypass:mode==='bypass_snap'}
      },
      onPointerMove(e:PointerEvent) {
        // Trim handles share this pointer and the edge scroller. A bubbled
        // trim move must never stop scrolling owned by the grip.
        if (active.current?.pointerId!==e.pointerId) return
        const {pointerId,clientX,clientY,shiftKey}=e
        function advance() {
          const d=update({pointerId,clientX,clientY,shiftKey})
          if (!d?.moved) return false
          const {ids,delta,rowDelta,copy,outside,rows,anchor,slip}=d
          preview(last=>last && last.ids===ids && last.delta===delta && last.rowDelta===rowDelta &&
            last.outside===outside && last.copy===copy && last.slip===slip ? last : {ids,delta,rowDelta,copy,outside,rows,anchor,slip})
          return d.horizontal && !outside
        }
        if (advance()) edgeScroll.move(pointerId,clientX,advance)
        else edgeScroll.stop(pointerId)
      },
      onPointerUp(e:PointerEvent) {
        const d=update(e)
        if (!d) return
        edgeScroll.stop(d.pointerId)
        active.current=null
        if (!d.moved) return
        skipClick.current=true
        preview(undefined)
        if(d.slip){
          if(!d.outside && (d.delta||d.slip.problem))p.slipClip(clip.id,d.delta)
          return
        }
        if (!d.outside && (d.delta || d.rowDelta)) p.dragClip(clip.id,d.delta,d.copy,d.rowDelta)
      },
      onPointerCancel:finish,
      onLostPointerCapture:finish,
      onClick(e:MouseEvent) {
        e.stopPropagation()
        if (!skipClick.current || !e.detail) p.select(clip.id,p.pointer.extend(e.nativeEvent))
        skipClick.current=false
      },
    }
  }
  return {ghost,clipHandlers,active,cancel}
}

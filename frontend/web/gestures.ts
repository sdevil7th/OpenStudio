import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { EdgeScroll } from './shell/edgeScroll'
import type { TimelineRange as Range } from './stream/range'
import { installTimelineWheel } from './shell/timelineWheel'
import type { PointerProfile } from './shell/pointer'
import { gridFrame, type Grid } from './shell/grid'
import { FRAME_LIMIT, RATE, type Clip, type Session } from './session'

type Edge = 'trim-start' | 'trim-end'
interface Controls {
  autoScroll?: boolean
  drawRange?: boolean
  drawPunch?:boolean
  editMode?: boolean
  range?: Range
  length: number
  doc: Session
  project: string
  recording: boolean
  setRange(range: Range): void
  pointer: PointerProfile
  resizeTracks(delta:number):void
  waveform(id:string,amount:number):void
  dragging:RefObject<unknown>
  cancelDrag():void
  grid: Grid
  frame: number
  scale: number
  busy: boolean
  selected: string
  projectRecall?:number
  zoom(scale: number): void
  seek(frame: number): void
  trim(id: string, action: Edge, frame: number): void
}
interface Position { pointer: number; x: number; scale: number }
interface Cut extends Position { doc?: Session; clip: Clip; edge: Edge; grid?: Grid; fine?:boolean }
interface RulerDrag extends Position {
  drawing?:boolean
  punch?:boolean
  original?:Range
  edge:'from'|'to'|'create'
  origin:number
  project:string
  recording:boolean
}
interface Anchor { seconds: number; offset: number }

export const boundZoom = (scale: number) => Math.max(.04, Math.min(640, scale))
export const tickStep = (scale: number) => [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(step => step * scale >= 36) ?? 900
export const boundFrame = (frame: number) => Math.max(0, Math.min(FRAME_LIMIT, Math.round(frame)))

// The drag can only shorten the original source window. Dragging back to
// the original edge or across the other edge cancels the proposed change.
export function trimFrame({ x, clip, scale, edge, grid, fine }: Cut, clientX: number) {
  const end = clip.start + clip.length
  const target = (edge === 'trim-start' ? clip.start : end) + Math.round((clientX - x) * RATE / scale * (fine ? .1 : 1))
  const at = grid ? gridFrame(target, grid) : target
  return target > clip.start && target < end && at > clip.start && at < end ? at : null
}

function fingers(touches: TouchList) {
  const a = touches[0], b = touches[1]
  return { middle: (a.clientX + b.clientX) / 2, distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
}

export function useTimelineGestures(p: Controls, scroll: RefObject<HTMLDivElement | null>,
  timeline: RefObject<HTMLDivElement | null>, space: number, edgeScroll: EdgeScroll) {
  const scrub = useRef<{ pointer:number; before:number; x:number; y:number; hold?:number } | null>(null)
  const [holding,hold]=useState(false)
  function resetScrub(){
    window.clearTimeout(scrub.current?.hold)
    scrub.current=null
  }
  const boundary = useRef<RulerDrag | null>(null)
  const [proposed, propose] = useState<Range>()
  const cut = useRef<Cut | null>(null)
  const pinching=useRef(false)
  const anchor = useRef<Anchor | null>(null)
  const [preview, setPreview] = useState<{ clip: Clip; edge: Edge; frame: number } | null>(null)
  const handlers = useRef(p)
  const previous = useRef(p.scale)
  const x = p.frame * p.scale / RATE
  const recalled=useRef(p.projectRecall)

  useLayoutEffect(() => { handlers.current = p })
  // A range gesture owns only a preview. Never apply an old gesture after
  // a project switch, transport change, zoom or keyboard range edit.
  useLayoutEffect(()=>{
    const trim=cut.current
    if (trim && (p.busy || trim.doc!==p.doc || trim.clip.id!==p.selected || trim.scale!==p.scale)) {
      edgeScroll.stop(trim.pointer)
      cut.current=null
      setPreview(null)
    }
    if (scrub.current && (p.busy || p.drawRange)) resetScrub()
    const drag=boundary.current
    if(drag && (drag.drawing!==p.drawRange || drag.punch!==p.drawPunch || drag.project!==p.project || drag.original!==p.range || drag.scale!==p.scale ||
        drag.recording!==p.recording || (p.busy && !p.recording))) {
      edgeScroll.stop(drag.pointer)
      hold(false)
      boundary.current=null
      propose(undefined)
    }
  },[p.drawRange,p.drawPunch,p.project,p.range,p.scale,p.busy,p.recording,p.doc,p.selected,edgeScroll])
  useLayoutEffect(() => {
    const el = scroll.current!
    const focus = anchor.current
    if (recalled.current!==p.projectRecall) {
      // Explicit recall overrides manual panning once, even with Follow disabled.
      recalled.current=p.projectRecall
      anchor.current=null
      el.scrollLeft=Math.max(0,x-space*.24)
    } else if (focus) {
      el.scrollLeft = Math.max(0, focus.seconds * p.scale - focus.offset)
      anchor.current = null
    } else if (previous.current !== p.scale) {
      // Button zoom keeps the playhead in place, or centers the visible range
      // when the playhead is off-screen.
      const cursor = p.frame * previous.current / RATE - el.scrollLeft
      const offset = cursor >= 0 && cursor <= space ? cursor : space / 2
      el.scrollLeft = (el.scrollLeft + offset) * p.scale / previous.current - offset
    } else if (cut.current || p.dragging.current) {
      // The pointer owns horizontal scrolling until release or cancellation.
    } else if (p.recording && p.autoScroll!==false && space<640 && !scrub.current && !boundary.current) {
      el.scrollLeft=Math.max(0,x-space*.5)
    } else if (p.autoScroll!==false && !scrub.current && !boundary.current && (x < el.scrollLeft || x > el.scrollLeft + space - 4)) {
      el.scrollLeft = Math.max(0, x - space * 0.24)
    }
    previous.current = p.scale
  }, [scroll, p.scale, p.frame, x, space, p.autoScroll, p.recording, p.projectRecall])

  function fitRange({from,to}:{from:number;to:number}) {
    if (to<=from || !Number.isFinite(to-from)) return
    const scale = boundZoom((space - 8) * RATE / (to-from))
    const focus={seconds:from / RATE, offset:from>0?4:0}
    if (scale===p.scale) {
      anchor.current=null
      scroll.current!.scrollLeft=Math.max(0,focus.seconds*scale-focus.offset)
    } else {
      anchor.current=focus
      p.zoom(scale)
    }
  }
  function fitSong(end:number) { fitRange({from:0,to:end}) }

  useEffect(() => {
    const el = scroll.current!
    let pinch: { seconds: number; distance: number; scale: number } | null = null
    function cancel() {
      edgeScroll.stop()
      if (scrub.current && !handlers.current.busy) handlers.current.seek(scrub.current.before)
      resetScrub()
      hold(false)
      boundary.current = null
      propose(undefined)
      cut.current = null
      setPreview(null)
      pinch = null
      pinching.current=false
    }
    function key(event: KeyboardEvent) {
      if (event.key!=='Escape' || !scrub.current && !boundary.current && !cut.current && !pinch) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    // Let one finger use native scrolling. Intercept two fingers only when
    // both start over audio or the ruler, preserving browser zoom elsewhere.
    function start(event: TouchEvent) {
      if (event.touches.length < 2) return
      handlers.current.cancelDrag()
      cancel()
      if (event.touches.length !== 2 || !Array.from(event.touches).every(touch =>
        touch.target instanceof Element && touch.target.closest('.ruler, .track-content'))) return
      const { middle, distance } = fingers(event.touches)
      if (distance < 4) return
      event.preventDefault()
      const scale = handlers.current.scale
      pinching.current=true
      pinch = { seconds: (middle - timeline.current!.getBoundingClientRect().left) / scale, distance, scale }
    }
    function move(event: TouchEvent) {
      if (!pinch || event.touches.length !== 2) return
      event.preventDefault()
      const { middle, distance } = fingers(event.touches)
      const left = timeline.current!.getBoundingClientRect().left + el.scrollLeft
      const scale = boundZoom(pinch.scale * distance / pinch.distance)
      const offset = middle - left
      if (scale === handlers.current.scale) {
        el.scrollLeft = pinch.seconds * scale - offset
        anchor.current = null
      } else anchor.current = { seconds: pinch.seconds, offset }
      handlers.current.zoom(scale)
    }
    function finish() { pinch = null; pinching.current=false }
    const removeWheel = installTimelineWheel(el,()=>{
      const current = handlers.current
      if (pinch || scrub.current || boundary.current || cut.current || current.dragging.current) return
      return {
        pointer:current.pointer, resizeTracks:current.resizeTracks, waveform:current.waveform,
        zoom(amount,clientX) {
          const scale=boundZoom(current.scale*Math.exp(-amount*.0015))
          if (current.scale===scale) return
          const offset = Math.max(0,clientX-timeline.current!.getBoundingClientRect().left-el.scrollLeft)
          anchor.current={seconds:(el.scrollLeft+offset)/current.scale,offset}
          current.zoom(scale)
        },
      }
    })
    el.addEventListener('touchstart', start, { passive: false })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', finish)
    el.addEventListener('touchcancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    return () => {
      resetScrub()
      removeWheel()
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', finish)
      el.removeEventListener('touchcancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
    }
  }, [scroll, timeline])

  function locate(clientX: number) {
    if (!p.busy) p.seek(gridFrame((clientX - timeline.current!.getBoundingClientRect().left) * RATE / p.scale, p.grid))
  }
  function atRuler(clientX:number) {
    const raw=(clientX-timeline.current!.getBoundingClientRect().left)*RATE/p.scale
    return Math.max(0,Math.min(p.length,gridFrame(Math.max(0,raw),p.grid)))
  }

  const minimum=p.editMode?1:RATE/4
  function rangeAt(drag:RulerDrag,clientX:number):Range|undefined {
    const frame=atRuler(clientX)
    if(drag.edge==='create') {
      if(Math.abs(drag.origin-frame)<minimum) return
      return {mode:p.editMode?'edit':p.drawPunch?'punch':'loop',from:Math.min(frame,drag.origin),to:Math.max(frame,drag.origin)}
    }
    const r=drag.original!
    return drag.edge==='from' ? {...r,from:Math.min(frame,r.to-minimum)} : {...r,to:Math.max(frame,r.from+minimum)}
  }
  function cancelSeek(event: PointerEvent) {
    if (boundary.current?.pointer===event.pointerId) {
      edgeScroll.stop(event.pointerId)
      hold(false)
      boundary.current=null
      propose(undefined)
    }
    if (scrub.current?.pointer !== event.pointerId) return
    if (!p.busy) p.seek(scrub.current.before)
    resetScrub()
  }
  const ruler = {
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || boundary.current || cut.current || p.dragging.current || scrub.current) return
      // A loop chosen during free recording applies on subsequent playback.
      // Never move an armed punch while the recorder owns its boundaries.
      if (p.length>=minimum && (!p.busy || (p.recording && !p.editMode && p.range?.mode!=='punch'))) {
        const x=event.clientX-timeline.current!.getBoundingClientRect().left
        const hit=event.pointerType==='mouse'?10:22
        const from=p.range?Math.abs(x-p.range.from*p.scale/RATE):Infinity
        const to=p.range?Math.abs(x-p.range.to*p.scale/RATE):Infinity
        const edge=p.drawRange||event.shiftKey?'create':Math.min(from,to)<=hit?(from<to?'from':'to'):undefined
        if(edge) {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          boundary.current={pointer:event.pointerId,x:edgeScroll.world(event.clientX),scale:p.scale,origin:atRuler(event.clientX),
            edge,drawing:p.drawRange,punch:p.drawPunch,original:p.range,project:p.project,recording:p.recording}
          return
        }
      }
      if(p.busy) return
      event.currentTarget.setPointerCapture(event.pointerId)
      const {pointerId:pointer,clientX:x,clientY:y}=event
      scrub.current={pointer,before:p.frame,x,y}
      if(event.pointerType==='mouse' || p.length<minimum){
        locate(x)
        return
      }
      // A tap seeks on release. Motion before the hold scrubs normally.
      // Never move the playhead merely because a range is being drawn.
      const down=scrub.current
      down.hold=window.setTimeout(()=>{
        if(scrub.current!==down)return
        const current=handlers.current
        resetScrub()
        if(current.busy || current.doc!==p.doc || current.scale!==p.scale ||
          current.range!==p.range || current.drawRange || pinching.current)return
        boundary.current={pointer,x:edgeScroll.world(x),scale:p.scale,origin:atRuler(x),edge:'create',
          drawing:p.drawRange,punch:p.drawPunch,original:p.range,project:p.project,recording:false}
        hold(true)
      },400)
    },
    onPointerMove(event: PointerEvent) {
      const drag=boundary.current
      if(drag?.pointer===event.pointerId) {
        const {clientX,pointerId}=event
        if (Math.abs(edgeScroll.world(clientX)-drag.x)<3) {
          edgeScroll.stop(pointerId)
          propose(undefined)
        } else {
          const advance=()=>propose(rangeAt(drag,clientX))
          advance()
          edgeScroll.move(pointerId,clientX,advance)
        }
      }
      const down=scrub.current
      if (down?.pointer === event.pointerId) {
        if(down.hold!==undefined){
          if(Math.hypot(event.clientX-down.x,event.clientY-down.y)<6)return
          window.clearTimeout(down.hold)
          down.hold=undefined
        }
        locate(event.clientX)
      }
    },
    onPointerUp(event: PointerEvent) {
      const drag=boundary.current
      if(drag?.pointer===event.pointerId) {
        edgeScroll.stop(event.pointerId)
        hold(false)
        boundary.current=null
        propose(undefined)
        if(Math.abs(edgeScroll.world(event.clientX)-drag.x)<3) {
          if(drag.edge!=='create') locate(event.clientX)
        } else {
          const next=rangeAt(drag,event.clientX)
          if(next && next.to<=p.length) p.setRange(next)
        }
        return
      }
      if (scrub.current?.pointer !== event.pointerId) return
      resetScrub()
      locate(event.clientX)
    },
    onPointerCancel: cancelSeek, onLostPointerCapture: cancelSeek,
  }

  function cancelCut(event: PointerEvent) {
    if (cut.current?.pointer !== event.pointerId) return
    edgeScroll.stop(event.pointerId)
    cut.current = null
    setPreview(null)
  }
  function grip(clip: Clip, edge: Edge) {
    return {
      onPointerDown(event: PointerEvent) {
        if (p.busy || !event.isPrimary || event.button !== 0 || cut.current || boundary.current || scrub.current || p.dragging.current) return
        const trim = event.pointerType === 'mouse' ? p.pointer.trim(event.nativeEvent) : 'resize'
        if (trim !== 'resize' && trim !== 'fine') return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        cut.current = { doc:p.doc, clip, edge, grid: trim==='fine'?undefined:p.grid, fine:trim==='fine',
          pointer: event.pointerId, x: edgeScroll.world(event.clientX), scale: p.scale }
      },
      onPointerMove(event: PointerEvent) {
        const {clientX,pointerId}=event
        const drag=cut.current
        if (drag?.pointer !== pointerId) return
        function advance() {
          if (!drag || drag!==cut.current) return
          const frame=trimFrame(drag,edgeScroll.world(clientX))
          setPreview(frame === null ? null : { clip, edge, frame })
        }
        advance()
        if (Math.abs(edgeScroll.world(clientX)-drag.x)>=3) edgeScroll.move(pointerId,clientX,advance)
        else edgeScroll.stop(pointerId)
      },
      onPointerUp(event: PointerEvent) {
        const drag = cut.current
        if (drag?.pointer !== event.pointerId) return
        cancelCut(event)
        if (p.busy || drag.clip !== clip || p.selected !== clip.id || p.scale !== drag.scale ||
            Math.abs(edgeScroll.world(event.clientX) - drag.x) < 3) return
        const frame = trimFrame(drag, edgeScroll.world(event.clientX))
        if (frame !== null) p.trim(clip.id, edge, frame)
      },
      onPointerCancel: cancelCut, onLostPointerCapture: cancelCut,
      // A fine trim uses the same key as toggling selection. The click
      // following pointerup belongs to the handle, not the clip body.
      onClick(event: { stopPropagation(): void }) { event.stopPropagation() },
    }
  }
  const busyGesture=()=>!!(pinching.current || cut.current || boundary.current || scrub.current)
  return { fitRange, fitSong, locate, ruler, grip, preview, proposed, holding, x, busyGesture }
}

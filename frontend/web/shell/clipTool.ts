import { useLayoutEffect, useRef, type PointerEvent, type MouseEvent, type RefObject } from 'react'
import { RATE, type Clip } from '../session'
import type { Snapshot } from '../library'
import { gridFrame, type Grid } from './grid'
import { locked, lockMessage } from './clipPolicy'
import { editClips } from './selection'
import { sequence } from './actions'

export const clipTools = ['select','split','mute'] as const
export type ClipTool = typeof clipTools[number]
type EditTool = Exclude<ClipTool,'select'>

export function toolFrame(x:number, scale:number, grid:Grid, bypass:boolean) {
  return gridFrame(x * RATE / scale, bypass ? {...grid, snap:false} : grid)
}

function inside(c:Clip,frame:number) {
  return frame>c.start && frame<c.start+c.length
}

// Like the desktop pointer tools, Mute works on exactly one hit. Split can
// fan out across an active selection but never from an unrelated anchor.
export function applyClipTool(state:Snapshot, tool:EditTool, anchor:Clip, frame:number, grid:Grid,
  selected:ReadonlySet<string>, trackFocus?:readonly string[]) {
  const {doc}=state
  const row=doc.tracks.find(t=>t.clips.includes(anchor))
  if(!row)throw Error('The clip changed. Try again.')
  if(row.id===doc.desktop?.trackId)throw Error('The desktop print is locked.')
  if(locked(anchor))throw Error(lockMessage)
  if(tool==='mute') {
    return sequence(state,new Set([anchor.id]),{id:'mute',name:'Mute clip',steps:['edit.muteClips']},frame,grid,undefined,false).state
  }
  if(!inside(anchor,frame))throw Error(grid.snap?'Split inside the clip. Zoom in or turn off snap at a grid edge.':'Split inside the clip.')
  const tracks=trackFocus?.includes(row.id) ? new Set(trackFocus) : undefined
  const targets=new Set([anchor.id])
  if(tracks || !trackFocus && selected.has(anchor.id)) {
    for(const t of doc.tracks) {
      if(t.id===doc.desktop?.trackId)continue
      for(const c of t.clips) {
        if(!locked(c) && inside(c,frame) && (tracks?tracks.has(t.id):selected.has(c.id)))targets.add(c.id)
      }
    }
  }
  return editClips(state,targets,'split',frame,grid).state
}

export interface ToolControls {
  tool:ClipTool
  onTool(tool:EditTool,clip:Clip,frame:number):void
}
type Hit=PointerEvent<HTMLButtonElement>
interface Stroke {
  id:number
  origin:number
  clip:Clip
  x:number
  y:number
  frame:number
}
interface Timeline extends ToolControls {
  busy:boolean
  trackIds:readonly string[]
  focusId?:string
  scale:number
  doc:Snapshot['doc']
  grid:Grid
  selectedIds:ReadonlySet<string>
  select(id:string,extend:boolean):void
}

// Only a primary tap commits. Native touch scroll and pinch keep their normal
// ownership. The snapped guide is local to the hovered clip, outside React.
export function useClipTool(p:Timeline,timeline:RefObject<HTMLElement|null>) {
  const target=useRef<Stroke | undefined>(undefined)
  const guide=useRef<HTMLElement|null>(null)
  const editing=p.tool!=='select' && !p.busy
  // Parent computes trackIds each render. Invalidate only on an actual scope change.
  const scope=editing?JSON.stringify([p.focusId,p.trackIds]):''
  function cancel(){
    target.current=undefined
    guide.current?.style.removeProperty('--tool-cut')
    guide.current=null
  }
  useLayoutEffect(()=>{
    if(!editing)return
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape')cancel()}
    const viewport=timeline.current?.closest('.timeline-scroll')
    viewport?.addEventListener('scroll',cancel)
    window.addEventListener('pointerdown',cancel,true)
    window.addEventListener('blur',cancel)
    window.addEventListener('pagehide',cancel)
    window.addEventListener('keydown',key,true)
    document.addEventListener('visibilitychange',cancel)
    return ()=>{
      cancel()
      viewport?.removeEventListener('scroll',cancel)
      window.removeEventListener('pointerdown',cancel,true)
      window.removeEventListener('blur',cancel)
      window.removeEventListener('pagehide',cancel)
      window.removeEventListener('keydown',key,true)
      document.removeEventListener('visibilitychange',cancel)
    }
  },[editing,p.doc,p.tool,p.scale,p.selectedIds,p.grid.snap,p.grid.division,scope,timeline])
  function frameAt(event:Hit) {
    const left=timeline.current!.getBoundingClientRect().left
    return toolFrame(event.clientX-left,p.scale,p.grid,event.ctrlKey || event.metaKey)
  }
  function handlers(clip:Clip,busy:()=>boolean) {
    function moved(event:Hit,down:Stroke) {
      return Math.hypot(event.clientX-down.x,event.clientY-down.y)>6
    }
    function preview(event:Hit,frame:number) {
      if(p.tool!=='split' || locked(clip))return
      guide.current=event.currentTarget
      if(inside(clip,frame))
        guide.current.style.setProperty('--tool-cut',(frame-clip.start)*p.scale/RATE+'px')
      else guide.current.style.removeProperty('--tool-cut')
    }
    return {
      onPointerDown(event:Hit) {
        if(!event.isPrimary || event.button!==0 || !editing || busy())return
        const origin=timeline.current!.getBoundingClientRect().left
        const frame=toolFrame(event.clientX-origin,p.scale,p.grid,event.ctrlKey || event.metaKey)
        target.current={id:event.pointerId,clip,x:event.clientX,y:event.clientY,frame,origin}
        preview(event,frame)
      },
      onPointerMove(event:Hit) {
        if(!event.isPrimary || busy())return
        const down=target.current
        if(down && moved(event,down))return cancel()
        if(p.tool==='split' && (!event.buttons || down))preview(event,down?.frame??frameAt(event))
      },
      onPointerUp(event:Hit) {
        const down=target.current
        cancel()
        if(!down || down.id!==event.pointerId || down.clip!==clip || moved(event,down) ||
          !event.isPrimary || event.button!==0 || busy() || !editing || p.tool==='select' ||
          timeline.current?.getBoundingClientRect().left!==down.origin)return
        p.onTool(p.tool,clip,down.frame)
      },
      onPointerCancel:cancel,
      onPointerLeave:cancel,
      onLostPointerCapture:cancel,
      onClick(event:MouseEvent) {
        event.stopPropagation()
        // Keyboard and accessibility activation still select the clip.
        if(event.detail===0 && !busy())p.select(clip.id,false)
      },
    }
  }
  return {handlers,cancel}
}

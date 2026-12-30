import type {WorkspaceTarget} from './shell/workspaceEntries'
import {folders} from './shell/trackFolders'
import {razorIntervals,type RazorArea} from './shell/razor'
import {unavailable} from './live/destinations'
import type { TakeEnvelope } from './wave/take'
import {chordTimes} from './instruments/chordMap'
import {chordLabel} from '../src/utils/compositionHarmony'
import { MeterLane } from './metronome/MeterEditor'
import { TempoLane } from './metronome/TempoLane'
import { clipLanes } from './clipLanes'
import { rampAt } from './clipLevel'
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal, FolderTree, Flag, Move, AudioLines, Layers3, Plus, Link2, LockKeyhole, Headphones, Mic, Music2, Maximize2, Monitor, FolderOpen, Piano } from 'lucide-react'
import { clock, end, RATE, FRAME_LIMIT, TRACK_LIMIT, type Clip, type Source, type Track } from './session'
import { Button } from '../src/components/ui/Button'
import {Fader} from './MixerStrips'
import { DrumsIcon, KeysIcon, MicrophoneIcon } from '../src/components/icons'
import type { Marker } from './shell/markers'
import { bars, gridLines, mappedLines, nextGridFrame, type Grid } from './shell/grid'
import type { DragTarget, PointerProfile } from './shell/pointer'
import { adjacentClip, selectionSummary } from './shell/shortcuts'
import { useEdgeScroll } from './shell/edgeScroll'
import { useRazorPaint, type PaintControls } from './shell/paint'
import { useMarquee } from './shell/marquee'
import { useClipTool, type ToolControls } from './shell/clipTool'
import { useClipDrag } from './shell/clipDrag'
import { boundFrame, tickStep, useTimelineGestures } from './gestures'
import './gestures.css'
import { plan, WaveDisplay } from './wave/display'
import type { Snapshot } from './library'

type Vars = CSSProperties & Record<`--${string}`, string | number>

const Waveform = memo(function Waveform({ clip, sound, display, left, right, scale, amplitude, shift }: {
  shift?:number
  amplitude: number
  clip: Clip; sound: Source; display: WaveDisplay; left: number; right: number; scale: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const range = useMemo(() => plan(clip, scale, left, right), [clip, scale, left, right])
  const [error, setError] = useState(false)
  useEffect(() => {
    const element = canvas.current
    if (!element || !range) return
    delete element.dataset.ready
    const width = element.width = range.count
    const height = element.height = 96
    setError(false)
    return display.request(sound, range, pairs => {
      if (!pairs) { setError(true); return }
      const ctx = element.getContext('2d')
      if (!ctx) { setError(true); return }
      ctx.fillStyle = getComputedStyle(element).color
      for (let i = 0; i < width; ++i) {
        const at = Math.max(0, Math.min(clip.length-1,range.first + i*range.stride-range.offset))
        const level = amplitude * (clip.level ? clip.level.gain*rampAt(clip.level,at) : 1)
        const y = (1 - pairs[2 * i + 1]*level) * height / 2
        ctx.fillRect(i, y, 1, Math.max(1.5, (pairs[2 * i + 1] - pairs[2 * i])*level * height / 2))
      }
      element.dataset.ready = 'true'
    })
  }, [sound, range, display, clip, amplitude])
  if (!range) return null
  return <>
    <canvas aria-hidden="true" data-amplitude={amplitude} ref={canvas} className="absolute bottom-0 h-[72%] max-w-none"
      style={{ left: range.x, width: range.width,
        transform:shift===undefined?undefined:'translateX('+shift+'px)',opacity:shift===undefined?undefined:.75 }}/>
    {error && <span className="absolute bottom-1 text-xs" style={{ left: Math.max(0, range.x) }}>Waveform unavailable</span>}
  </>
})

function TrackType({ track }: { track: Track }) {
  const pattern = track.clips.find(c => c.pattern)?.pattern
  const Icon = !pattern ? MicrophoneIcon : pattern.voice === 'drums' ? DrumsIcon : KeysIcon
  if(track.layers) return <Layers3 className="track-count hidden shrink-0 md:inline" size={15} aria-label="Clip overlaps enabled"/>
  return <Icon className="track-count hidden shrink-0 md:inline" size={15}/>
}

function MarkerLane({ markers, scale, open, seek, busy }: {
  markers: Marker[]; scale: number; open(): void; seek(n: number): void; busy: boolean
}) {
  const groups: { marker: Marker; left: number; count: number }[] = []
  for (const marker of markers) {
    const left = marker.from * scale / RATE
    const previous = groups.at(-1)
    if (previous && left - previous.left < 44) previous.count++
    else groups.push({ marker, left, count: 1 })
  }
  return <div className="flex border-b border-neutral-900 bg-neutral-800">
    <button type="button" disabled={busy} aria-label="Region/Marker Manager" onClick={open}
      className="track-head sticky left-0 z-20 flex min-h-(--touch) items-center justify-center gap-2 bg-neutral-800 px-2 text-xs hover:bg-neutral-700">
      <Flag size={14}/><span className="rail-label">Markers</span>{markers.length}
    </button>
    <div className="relative w-(--timeline) overflow-hidden">
      {groups.map(({ marker, left, count }, i) => {
        const width = Math.min(160, (groups[i+1]?.left ?? Infinity) - left)
        return <button key={marker.id} type="button" disabled={busy} onClick={() => count > 1 ? open() : seek(marker.from)}
          aria-label={count > 1 ? 'Open ' + count + ' markers near ' + clock(marker.from) : 'Jump to ' + marker.name}
          title={marker.name + ' · ' + clock(marker.from)} className="marker-flag absolute inset-y-0 truncate px-1 text-left text-xs hover:bg-neutral-700"
          style={{ '--position': left + 'px', '--size':width + 'px', '--mark':marker.color } as Vars}>
          {count > 1 ? count + ' · ' : ''}{marker.name}
        </button>
      })}
      {markers.map(m => m.to !== undefined && <i key={m.id} className="marker-span pointer-events-none absolute bottom-0 h-0.5"
        style={{ '--position':m.from * scale / RATE + 'px', '--size':(m.to-m.from) * scale / RATE + 'px', '--mark':m.color } as Vars}/>)}
    </div>
  </div>
}

interface Props extends Snapshot, PaintControls, ToolControls {
  drawPunch?:boolean
  focusId?:string
  trackIds:string[]
  selectTrack(id:string,extend?:boolean):void
  routed:string[]
  armTrack(track:Track):void
  inputName:string
  splitInput:boolean
  pointer: PointerProfile
  linked: boolean
  resizeTracks(delta:number):void
  slipClip(id:string,delta:number):void
  pasteAt?(frame:number, track?:Track):void
  dragClip(id:string,delta:number,copy:boolean,rowDelta?:DragTarget):void
  autoScroll?:boolean
  focused?:boolean
  projectRecall?:number
  mixing?:boolean
  inspecting?:boolean
  fxOrigin?:{current:HTMLButtonElement|null}
  enlargement?:number
  fit?:{current:((span:{from:number;to:number})=>void)|null}
  openTempo(): void
  openMeter(): void
  openMarkers(): void
  openChords(): void
  frame: number; scale: number; selected: string; busy: boolean; recording: boolean
  compactTracks(ids:string[],compact:boolean):void
  browseLanes(track:Track,id?:string):void
  manageTracks(folder?:{ids:string[];path:string[]}):void
  folded:string[]; grid: Grid; trackSettings(id:string): void
  playing?:boolean
  saving?:boolean
  areas?:readonly RazorArea[]
  drawRange?:boolean
  setRange(range: NonNullable<Props['range']>): void
  range?: import('./stream/range').TimelineRange
  editMode?: boolean
  transportRange?: import('./stream/range').Range
  recordStart: number; peak: number; wave?:TakeEnvelope
  seek(frame: number): void
  zoom(scale: number): void
  trim(id: string, action: 'trim-start' | 'trim-end', frame: number): void
  selectClips(ids:string[]):void
  selectedIds: Set<string>
  select(id: string, extend: boolean): void
  patch(track: Track, change: Partial<Track>): void
  record(): void
  inputSettings(): void
  importAudio(): void
  expandMixer(): void
  openChannel(id:string,origin:HTMLButtonElement):void
  addTrack(): void
  instrument(): void
  desktopOverdub(): void
  openProject(): void
}

const RecordingWave = memo(function RecordingWave({wave,left,right,scale,frames}:{
  wave:TakeEnvelope;left:number;right:number;scale:number;frames:number
}){
  if(!frames||right<=left) return null
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-y-0 h-full"
    style={{left,width:right-left}} viewBox={'0 0 '+(right-left)+' 100'} preserveAspectRatio="none">
    <path stroke="#ffabb4" strokeWidth="1.1" d={wave.path(left,right,scale)}/>
  </svg>
})

function revealTrack(viewport:HTMLElement,stack:HTMLElement,item:HTMLElement) {
  const rect=item.getBoundingClientRect()
  const viewportTop=viewport.getBoundingClientRect().top
  const bottom=viewportTop+viewport.clientHeight
  const top=stack.getBoundingClientRect().bottom
  // When the full marker stack is still visible, it can scroll away as
  // the viewport moves downward. Reserve only the part that stays pinned.
  const pinned=viewportTop+stack.offsetHeight+(parseFloat(stack.style.top)||0)
  if(rect.top<top) viewport.scrollTop-=top-rect.top
  else if(rect.bottom>bottom) viewport.scrollTop+=Math.max(0,Math.min(rect.top-pinned,rect.bottom-bottom))
}

// Native focus scrolling does not account for the sticky track controls.
// A long clip may fill the viewport, so reveal its start and a useful part
// of the body rather than trying to fit the entire clip.
function revealClip(viewport:HTMLElement,stack:HTMLElement,item:HTMLElement,space:number) {
  revealTrack(viewport,stack,item)
  const left=item.offsetLeft, visible=Math.min(item.offsetWidth,44,space)
  if (left<viewport.scrollLeft || left+visible>viewport.scrollLeft+space)
    viewport.scrollLeft=Math.max(0,left-8)
}

// A lane picker can address a tiny clip far outside the current viewport.
// Keep the cursor and zoom fixed; account for both sticky edges on return.
export function focusLaneClip(root:HTMLElement|null,id:string){
  const button=root?.querySelector<HTMLButtonElement>('.audio-clip[data-primary]:enabled:not([aria-disabled="true"])')
  if(!button||(button.dataset.marqueeId??button.dataset.referenceClip)!==id||!button.getClientRects().length||button.closest('[inert]'))return false
  const viewport=button.closest<HTMLElement>('.timeline-scroll')
  const stack=viewport?.querySelector<HTMLElement>('[data-ruler-stack]')
  const head=button.closest('.track-row')?.querySelector<HTMLElement>('.track-head')
  if(!viewport||!stack||!head)return false
  button.focus({preventScroll:true})
  revealClip(viewport,stack,button,Math.max(1,viewport.clientWidth-head.offsetWidth))
  return document.activeElement===button
}

// A touch activation need not satisfy :focus-visible. Explicitly reveal
// the selected header after a modal closes, including on compact tracks.
export function focusWorkspaceTarget(root:HTMLElement|null,target:WorkspaceTarget){
  const studio=root?.closest('.studio')
  if(!studio)return false
  const viewport=studio.querySelector<HTMLElement>('.timeline-scroll')
  const stack=viewport?.querySelector<HTMLElement>('[data-ruler-stack]')
  const visible=(e:HTMLElement)=>!!e.getClientRects().length&&!e.closest('[inert],[hidden],[aria-hidden="true"]')
  if('trackId' in target){
    const row=Array.from(studio.querySelectorAll<HTMLElement>('.track-row')).find(el=>el.dataset.waveTrack===target.trackId)
    const button=row&&Array.from(row.querySelectorAll<HTMLButtonElement>('.track-identity button:enabled')).find(visible)
    if(!button||!viewport||!stack)return false
    button.focus({preventScroll:true})
    revealTrack(viewport,stack,button)
    return document.activeElement===button
  }
  const selector=target.region==='Transport'?'.transport .position':target.region==='Timeline'?
    '.ruler:not([aria-disabled="true"])':'header button[aria-label="Command palette"]:enabled'
  const node=studio.querySelector<HTMLElement>(selector)
  if(!node||!visible(node))return false
  if(target.region==='Timeline'&&viewport&&stack)
    viewport.scrollTop=Math.max(0,stack.offsetHeight-node.offsetHeight)
  node.focus({preventScroll:true})
  return document.activeElement===node
}

export function Arrangement(p: Props) {
  const announcement=useMemo(()=>selectionSummary(p.doc,p.selectedIds),[p.doc,p.selectedIds])
  const marks=useMemo(()=>{
    if(!p.areas?.length) return
    const byClip=new Map<string,string>()
    const intervals=razorIntervals(p.doc,p.areas)
    for(const t of p.doc.tracks) for(const clip of t.clips){
      const spans=intervals.get(clip.id)
      if(!spans) continue
      // One highlight per affected clip, even with 32 separate intervals.
      const percent=(frame:number)=>(frame-clip.start)*100/clip.length+'%'
      const stops=spans.map(s=>{
        const a=percent(s.from), b=percent(s.to)
        return 'transparent '+a+', #e5bc6259 '+a+' '+b+', transparent '+b
      })
      byClip.set(clip.id,'linear-gradient(to right,'+stops.join(',')+')')
    }
    return byClip
  },[p.doc,p.areas])
  const scroll = useRef<HTMLDivElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const rulerStack = useRef<HTMLDivElement>(null)
  const mixRow=useRef<HTMLElement|null>(null)
  const lastInspector=useRef(p.inspecting)
  const display = useMemo(() => new WaveDisplay(), [p.doc.id])
  useEffect(() => () => display.clear(), [display])
  const armReasons=useMemo(()=>p.doc.tracks.map(track=>unavailable(p.doc,track)),[p.doc])
  const headings=useMemo(()=>folders(p.doc.tracks).headings,[p.doc.tracks])
  const layouts=useMemo(()=>p.doc.tracks.map(t=>t.layers?clipLanes(t.clips):undefined),[p.doc.tracks])
  const [chunk, setChunk] = useState(0)
  const edgeScroll=useEdgeScroll(scroll,timeline)
  const editing=p.tool!=='select'
  const tool=useClipTool(p,timeline)
  const painter=useRazorPaint(p,edgeScroll,scroll)
  const {ghost:previewDrag,clipHandlers,active,cancel:cancelDrag}=useClipDrag(editing || p.areas?.length || p.painting ? {...p,busy:true} : p,edgeScroll)
  const activeDrag=active
  const marquee=useMarquee(p.painting ? {...p,busy:true} : p,edgeScroll,active,scroll,timeline,rulerStack)
  const [gains,scaleWave]=useState(()=>new Map<string,number>())
  useEffect(()=>{
    scaleWave(prev=>{
      const next = new Map([...prev].filter(([id])=>p.doc.tracks.some(t=>t.id===id)))
      return next.size===prev.size?prev:next
    })
  },[p.doc.tracks])
  function waveform(id:string,amount:number) {
    scaleWave(prev=>new Map(prev).set(id,Math.max(.1,Math.min(5,(prev.get(id)??1)*(amount>0?.9:1.1)))))
  }
  const [space, setSpace] = useState(500)
  useLayoutEffect(() => {
    const el = scroll.current!
    const stack=rulerStack.current!
    const header=timeline.current!.previousElementSibling as HTMLElement
    function resize(){
      // Let the extra lanes scroll when a landscape phone cannot fit the
      // complete pinned header and a track. Let even the ruler scroll away
      // if pinning it would leave less than one touch target for the clip.
      const rulerHeight=header.offsetHeight
      const pinned=el.clientHeight<rulerHeight+44 ? 0 :
        Math.min(stack.offsetHeight,Math.max(rulerHeight,el.clientHeight-92))
      stack.style.top=(pinned-stack.offsetHeight)+'px'
      el.style.scrollPaddingTop=pinned+'px'
      setSpace(Math.max(1, el.clientWidth - header.offsetWidth))
    }
    const measure = new ResizeObserver(resize)
    measure.observe(el)
    measure.observe(header)
    measure.observe(stack)
    resize()
    return () => measure.disconnect()
  }, [])
  const length = end(p.doc)
  const markers = p.doc.markers ?? []
  const chords=useMemo(()=>chordTimes(p.doc),[p.doc])
  const last = markers.reduce((frame, m) => Math.max(frame, m.to ?? m.from), Math.max(chords.at(-1)?.to??0,p.doc.tempoMarkers?.at(-1)?.frame ?? 0,p.doc.meterMarkers?.at(-1)?.frame ?? 0))
  const duration = Math.min(FRAME_LIMIT / RATE, Math.max(Math.ceil(space / p.scale),
    12, Math.ceil(Math.max(p.frame, length, last) / RATE) + 3))
  const width = Math.max(space, duration * p.scale, last * p.scale / RATE + (p.grid.map?96:44))
  // Virtualize both the ruler and waveform. The guard band absorbs ordinary
  // scroll drift without creating a full-length canvas at maximum zoom.
  const left = Math.max(0, (chunk - 1) * 512), right = (chunk + 2) * 512 + space
  const lines = p.grid.musical ? gridLines(p.grid, p.scale) : undefined
  const {map,division,meter:{numerator,denominator}}=p.grid
  const mapped=useMemo(()=>map && p.grid.musical ?
    mappedLines(map,division,{numerator,denominator},p.scale,left,right,p.grid.meters):undefined,
    [map,p.grid.meters,p.grid.musical,division,numerator,denominator,p.scale,left,right])
  const mappedStyle=(label:boolean):CSSProperties|undefined=>mapped?{
    backgroundImage:mapped.major+', '+mapped.minor,
    backgroundSize:(right-left)+'px '+(label?'33%':'100%')+', '+(right-left)+'px '+(label?'15%':'100%'),
    backgroundPosition:left+'px bottom',backgroundRepeat:'no-repeat',
  }:undefined
  const step = lines?.major ?? tickStep(p.scale)
  const firstTick = Math.floor(left / p.scale / step)
  const lastTick = Math.min(Math.ceil(duration / step), Math.ceil(right / p.scale / step))
  const { x, ruler, grip, preview, proposed, holding, ...gestures } = useTimelineGestures({
    ...p, busy:p.busy || !!p.painting, length, project:p.doc.id, dragging:p.painting?painter.active:marquee.dragging,
    cancelDrag(){tool.cancel();cancelDrag();marquee.cancel();painter.cancel()}, waveform,
  }, scroll, timeline, space, edgeScroll)
  const painted=proposed ?? p.range
  useLayoutEffect(()=>{
    const fit=p.fit
    if (!fit) return
    fit.current=gestures.fitRange
    return ()=>{fit.current=null}
  },[p.fit,gestures.fitRange])
  function fitSong() { gestures.fitSong(length) }
  const laneHandlers=p.painting ? {} : marquee.handlers(gestures.busyGesture,gestures.locate)
  function headerKey(event:KeyboardEvent<HTMLButtonElement>,index:number) {
    if(p.busy||event.defaultPrevented||event.nativeEvent.isComposing||event.keyCode===229||
       event.metaKey||event.ctrlKey||event.altKey)return
    const track=p.doc.tracks[index]
    if(event.key==='Enter' && event.shiftKey) {
      event.preventDefault()
      if(!event.repeat&&track.id!==p.doc.desktop?.trackId)p.selectTrack(track.id,true)
      return
    }
    if(event.shiftKey || (event.key!=='ArrowUp'&&event.key!=='ArrowDown'))return
    event.preventDefault()
    const target=index+(event.key==='ArrowUp'?-1:1)
    const row=scroll.current?.querySelectorAll<HTMLElement>('.track-row[data-wave-track]')[target]
    const selector=event.currentTarget.classList.contains('compact-track')?'.compact-track':'.rail-label'
    const button=row?.querySelector<HTMLButtonElement>('.track-identity button'+selector+':enabled')
    if(button && button.getClientRects().length)button.focus({preventScroll:true})
  }
  function emptyContext(event:MouseEvent,track?:Track) {
    if(event.target instanceof Element && event.target.closest('.audio-clip'))return
    if(p.busy || p.painting || p.drawRange || gestures.busyGesture() || marquee.dragging.current)return
    event.preventDefault()
    if(p.pasteAt && !p.areas?.length && timeline.current && (!track || track.id!==p.doc.desktop?.trackId)){
      // Desktop uses the actual pointer position, independent of grid snap.
      const at=Math.round((event.clientX-timeline.current.getBoundingClientRect().left)*RATE/p.scale)
      if(Number.isSafeInteger(at)&&at>=0&&at<=FRAME_LIMIT)return p.pasteAt(at,track)
    }
    if(track && track.id!==p.doc.desktop?.trackId)p.selectTrack(track.id)
    p.addTrack()
  }
  useLayoutEffect(()=>{
    const el=scroll.current
    if(el&&p.recording) el.scrollTop=el.scrollHeight
  },[p.recording])
  useLayoutEffect(()=>{
    // A newly added take or keyboard selection can otherwise land behind
    // the sticky ruler. Never recenter on playhead ticks or manual scroll.
    const viewport=scroll.current, stack=rulerStack.current
    const inspectorChanged=lastInspector.current!==p.inspecting
    lastInspector.current=p.inspecting
    const requested=mixRow.current
    mixRow.current=null
    if(!viewport || !stack || p.recording) return
    if(p.mixing && requested && viewport.contains(requested)){
      // Opening a strip does not change clip selection. Anchor the requested
      // row, not the previous selection, when strip heights expand.
      revealTrack(viewport,stack,requested)
      const focusable=Array.from(requested.querySelectorAll<HTMLButtonElement>('button:enabled'))
        .find(button=>button.getClientRects().length)
      focusable?.focus({preventScroll:true})
      return
    }
    // FX can be opened from a different track without changing the clip selection.
    const opener=p.fxOrigin?.current
    if(inspectorChanged && opener && viewport.contains(opener) && opener.getClientRects().length){
      revealTrack(viewport,stack,opener)
      return
    }
    if(p.focusId){
      const row=Array.from(viewport.querySelectorAll<HTMLElement>('[data-wave-track]')).find(el=>el.dataset.waveTrack===p.focusId)
      if(row){revealTrack(viewport,stack,row);return}
    }
    if(!p.selected) return
    const item=viewport.querySelector<HTMLElement>('.audio-clip[data-primary]')
    if(!item) return
    revealTrack(viewport,stack,item)
  },[p.selected,p.recording,p.focused,p.mixing,p.inspecting,p.projectRecall,p.fxOrigin,p.focusId])
  useLayoutEffect(()=>{
    // An edit, Undo, or removing the primary from a group of selected clips
    // may move a focused button without triggering another focus event.
    const item=document.activeElement
    if (!p.busy && scroll.current && rulerStack.current && item instanceof HTMLButtonElement &&
        item.matches(':focus-visible') && scroll.current.contains(item)) {
      if(item.matches('.audio-clip'))revealClip(scroll.current,rulerStack.current,item,space)
      else if(item.closest('.track-identity'))revealTrack(scroll.current,rulerStack.current,item)
    }
  },[p.busy,p.doc.tracks,p.selected,p.scale,p.focusId,p.folded,space])
  useLayoutEffect(()=>{
    if(!p.drawRange)return
    // A stack of tempo, meter, chord and marker lanes can exceed the
    // viewport. Reveal the actual ruler, leaving horizontal scroll intact.
    const el=scroll.current!, bar=timeline.current!
    const view=el.getBoundingClientRect(), rect=bar.getBoundingClientRect()
    if(rect.top<view.top)el.scrollTop+=rect.top-view.top
    else if(rect.bottom>view.bottom)el.scrollTop+=rect.bottom-view.bottom
    bar.focus({preventScroll:true})
  },[p.drawRange,p.inspecting,p.focused,p.mixing])
  const takeX=p.recordStart*p.scale/RATE
  const first = !p.doc.tracks.length && !p.recording
  const ghost=previewDrag?.slip?undefined:previewDrag
  const slip=previewDrag?.slip
  const creating=ghost?.rowDelta==='new'
  const full=ghost && p.doc.tracks.length+ghost.rows>TRACK_LIMIT
  const beforeStart=ghost && ghost.anchor+ghost.delta<0
  return <section className="arrangement relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Arrangement">
    {slip && previewDrag && <span aria-hidden="true" data-clip-preview="slip"
      className="pointer-events-none absolute top-1 right-2 z-40 max-w-[88%] rounded bg-zinc-950 px-2 py-1 text-xs text-amber-200 tabular-nums">
      {previewDrag.outside?'Cancel':slip.problem??('Slip · Source '+clock(slip.offset+previewDrag.delta)+' · '+(slip.offset+previewDrag.delta)+' frames'+
        (previewDrag.ids.size>1?' · '+previewDrag.ids.size+' clips':''))}
    </span>}
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true" aria-label="Clip selection">{announcement}</span>
    <span className="sr-only" aria-live="polite" aria-atomic="true">
      {p.range ? (p.range.mode==='edit'?'Selection':p.range.mode==='loop'?'Loop':'Punch')+' from '+clock(p.range.from)+' to '+clock(p.range.to) : 'No time range'}
    </span>
    <div ref={scroll} onScroll={event => setChunk(Math.max(0, Math.floor(event.currentTarget.scrollLeft / 512)))} className="timeline-scroll min-h-0 flex-1 overflow-auto" style={{
      '--extra-height': (p.enlargement??0)*40+'px',
      '--major': step * p.scale + 'px', '--minor': (lines?.minor ?? step / 4) * p.scale + 'px', '--timeline': width + 'px', '--cursor': x + 'px',
    } as Vars}>
      <div className="lanes relative flex min-h-full w-max flex-col">
        <div className="sticky top-0 z-30 bg-[#202124]" ref={rulerStack} data-ruler-stack>
          {map && p.doc.tempoMarkers && <TempoLane markers={p.doc.tempoMarkers} map={map} scale={p.scale}
            open={p.openTempo} frame={p.frame} seek={p.seek} busy={p.busy}/>}
          {p.grid.meters && p.doc.meterMarkers && <MeterLane points={p.doc.meterMarkers} meters={p.grid.meters}
            scale={p.scale} open={p.openMeter} frame={p.frame} seek={p.seek} busy={p.busy}/>}
          {chords.length>0 && <div className="flex border-b border-neutral-900 bg-neutral-800" aria-label="Project chord track">
            <button className="track-head sticky left-0 z-20 min-h-(--touch) bg-neutral-800 text-xs" disabled={p.busy} onClick={p.openChords}>Chords</button>
            <div className="relative w-(--timeline) overflow-hidden">
              {chords.map(({region,from,to})=><button key={region.id} className="absolute inset-y-1 truncate rounded border border-amber-600 bg-amber-900 px-1 text-left text-xs text-amber-100"
                style={{left:from*p.scale/RATE,width:Math.max(1,(to-from)*p.scale/RATE)}} disabled={p.busy}
                aria-label={'Jump to chord '+chordLabel(region)+' at beat '+(region.startBeat+1)} onClick={()=>p.seek(from)}>{chordLabel(region)}</button>)}
            </div>
          </div>}
          {markers.length > 0 && <MarkerLane markers={markers} scale={p.scale} open={p.openMarkers} seek={p.seek} busy={p.busy}/>}
          <div className="flex">
          <div className="track-head sticky left-0 z-20 flex items-center gap-2 bg-[#202124] px-3 text-xs font-medium text-zinc-300">
            <button className="new-track" aria-label="Add new track" disabled={p.busy} onClick={p.addTrack}><Plus size={14}/> Add Track</button>
            <span className="rail-label track-total flex items-center gap-2"><AudioLines size={15}/> Tracks {p.doc.tracks.length}</span>
            <button className="fit-song" aria-label="Fit song" title="Fit song" onClick={fitSong} disabled={!p.doc.tracks.length || p.busy}>
              <Maximize2 size={16}/><span>Fit</span>
            </button>
          </div>
          <div className="ruler relative h-10 cursor-crosshair" style={mappedStyle(true)} ref={timeline} {...ruler} data-selecting={p.drawRange||holding}
            title={p.drawPunch?'Drag to select a punch range.':p.editMode?'Hold and drag on touch, or Shift-drag to select for editing. Drag an edge to resize.':
              'Hold and drag on touch, or Shift-drag to select a loop. Drag an edge to resize.'}
            aria-description={p.drawPunch?'Drag to select a punch range.':p.editMode?(p.drawRange?'Drag to select for editing.':
              'Hold and drag on touch, or Shift-drag to select for editing. Use Range for exact times.'):'Hold and drag to loop. Use Range for exact times.'}
            role="slider" aria-label="Playhead" tabIndex={0} aria-disabled={p.busy}
            aria-valuemin={0} aria-valuemax={FRAME_LIMIT / RATE} aria-valuenow={p.frame / RATE} aria-valuetext={p.grid.musical ? bars(p.frame, p.grid) : clock(p.frame)}
            onKeyDown={event => {
              if (p.busy) return
              // Screen-reader increment/decrement may arrive as Up/Down
              // even though the ruler is horizontal.
              const key=event.key==='ArrowUp'?'ArrowRight':event.key==='ArrowDown'?'ArrowLeft':event.key
              if (p.grid.snap && (key === 'ArrowLeft' || key === 'ArrowRight')) {
                event.preventDefault()
                p.seek(nextGridFrame(p.frame, p.grid, key === 'ArrowLeft' ? -1 : 1, event.shiftKey))
                return
              }
              const delta = event.shiftKey ? RATE : RATE / 10
              const next = { ArrowLeft: p.frame - delta, ArrowRight: p.frame + delta, Home: 0, End: length }[key]
              if (next !== undefined) { event.preventDefault(); p.seek(boundFrame(next)) }
            }}>
            {mapped ? mapped.labels.map(label=><span key={label.bar} data-bar={label.bar}
              style={{'--x':label.x+'px'} as Vars} className="absolute top-2.5 pl-1.5 font-mono text-[11px] text-zinc-400">{label.bar}</span>) :
            Array.from({ length: Math.max(0, lastTick - firstTick) }, (_, i) => (i + firstTick) * step).map(i =>
              <span className="absolute top-2.5 pl-1.5 font-mono text-[11px] text-zinc-400"
              key={i} style={{ '--x': i * p.scale + 'px' } as Vars}>{lines ? Math.round(i / lines.barInterval) + 1 : i % 60 === 0 ? i / 60 + ':00' : String(i % 60).padStart(2, '0')}</span>)}
            {p.transportRange && <div aria-hidden="true" className="transport-bounds pointer-events-none absolute inset-x-auto top-0 z-10 h-1"
              data-mode={p.transportRange.mode} style={{left:p.transportRange.from*p.scale/RATE,
                width:(p.transportRange.to-p.transportRange.from)*p.scale/RATE}}/>}
            {painted && <div aria-hidden="true" className="ruler-range pointer-events-none absolute inset-y-0 border-x-2"
              style={{ left:painted.from * p.scale/RATE, width:(painted.to-painted.from)*p.scale/RATE,
                background:painted.mode==='edit'?'#65dab233':painted.mode==='loop'?'#61b4ff33':'#f2617733',
                color:painted.mode==='edit'?'#65dab2':painted.mode==='loop'?'#61b4ff':'#f26177',
                borderColor:'currentColor' }}>
              {(!p.busy || (p.recording && painted.mode==='loop')) && <>
                <i className="range-grip start"/><i className="range-grip end"/>
              </>}
            </div>}
            <div className="cursor-cap" />
          </div>
          </div>
        </div>
        {p.doc.tracks.map((track, index) => {
          const layout=layouts[index]
          const armed=p.routed.includes(track.id)
          const reason=armReasons[index]
          const active=p.trackIds.includes(track.id)
          const count=layout?.count??1
          const compact=p.folded.includes(track.id)
          const folderLabel=track.folderPath?.join(' › ')
          const editable=track.id!==p.doc.desktop?.trackId
          const laneAccess=count>1&&editable&&!p.busy&&!p.drawRange&&!p.painting&&!p.areas?.length
          function browse(id?:string){
            if(laneAccess&&!activeDrag.current&&!gestures.busyGesture()&&!marquee.dragging.current)
              p.browseLanes(track,id)
          }
          const keyboard={
            onKeyDown:(e:KeyboardEvent<HTMLButtonElement>)=>headerKey(e,index),
            'aria-keyshortcuts':editable?'ArrowUp ArrowDown Shift+Enter':'ArrowUp ArrowDown',
          }
          const hint='Up and down explore tracks.'+(editable?' Shift+Enter adds or removes this track.':'')
          function laneStyle(i:number):CSSProperties {
            if(!layout || count===1) return compact?{top:2,bottom:2}:{}
            const top=layout.lanes[i]*100/count
            return {top:'calc('+top+'% + 3px)',bottom:'auto',height:'calc('+100/count+'% - 6px)'}
          }
          return <Fragment key={track.id}>
          {track.spacer&&<div data-track-spacer aria-hidden="true" className="h-4 shrink-0 border-y border-neutral-900 bg-black/40"/>}
          {headings[index].map(({path,ids})=>{
            const all=ids.every(id=>p.folded.includes(id))
            const label=path.join(' › ')
            return <div key={label} className="border-y border-neutral-950 bg-neutral-800">
              <div className="sticky left-0 z-10 flex" style={{width:'calc(var(--head) + '+space+'px)'}}>
              <button className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-2 text-left text-xs hover:bg-neutral-700"
                style={{paddingLeft:10+10*(path.length-1)}}
                aria-label={(all?'Expand folder ':'Compact folder ')+label}
                aria-description={ids.length+' tracks including subfolders. Keeps all lanes visible and leaves audio routing unchanged.'}
                title={label} disabled={p.busy||!!p.painting||!!p.drawRange}
                onClick={()=>{
                  if(!gestures.busyGesture()&&!marquee.dragging.current)p.compactTracks(ids,!all)
                }}>
                {all?<ChevronRight size={16}/>:<ChevronDown size={16}/>}
                <FolderTree className="shrink-0 text-sky-300" size={16}/>
                <bdi className="min-w-0 flex-1 truncate">{path.at(-1)}</bdi>
                <span className="shrink-0 text-zinc-300">{all?'Expand':'Compact'} · {ids.length}</span>
              </button>
              <button className="flex size-11 shrink-0 items-center justify-center text-sky-200 hover:bg-neutral-700"
                aria-label={'Manage folder '+label} aria-haspopup="dialog" title="Manage folder and subfolders"
                disabled={p.busy||!!p.painting||!!p.drawRange||!!p.areas?.length}
                onClick={()=>{
                  if(!gestures.busyGesture()&&!marquee.dragging.current)p.manageTracks({ids,path})
                }}><MoreHorizontal size={18}/></button>
              </div>
            </div>
          })}
          <div className="track-row flex" data-track-selected={active} data-armed={armed} data-folded={compact} data-wave-track={track.id} data-layers={layout?.count}
            style={{ '--track': track.color,...(count>1&&{height:'auto',
              minHeight:compact?count*52:'max('+count*64+'px, calc(var(--height) + var(--extra-height, 0px)))'}) } as Vars}>
          <div className={'track-head sticky left-0 z-20 flex flex-col justify-center gap-1 px-2 sm:px-3 ' +
            (active ? 'bg-neutral-700' : 'bg-neutral-800')}>
            <div className="track-identity" onFocus={event=>{
              if(event.target.matches(':focus-visible')&&scroll.current&&rulerStack.current)
                revealTrack(scroll.current,rulerStack.current,event.target)
            }}>
            <button className="compact-track" {...keyboard} aria-pressed={active} aria-label={'Mix ' + track.name} onClick={event=>{
              mixRow.current=event.currentTarget.closest<HTMLElement>('.track-head')
              p.selectTrack(track.id)
              if(compact)p.compactTracks([track.id],false)
              p.expandMixer()
            }}
              aria-description={['Track '+(index+1),folderLabel,track.muted?'Muted':'',track.soloed?'Solo':'',track.recordSafe?'Record-safe':'',armed?'Armed for next take':'',hint].filter(Boolean).join(' · ')}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              {track.muted || track.soloed ? <span className="track-state" aria-hidden="true">
                {track.muted ? 'Mute' : 'Solo'}{track.muted && track.soloed && ' + S'}
              </span> : track.id === p.doc.desktop?.trackId ? <LockKeyhole size={16}/> : track.layers ? <Layers3 size={18} aria-label="Clip overlaps enabled"/> : <AudioLines size={18}/>}
              <small>{track.name}</small>
            </button>
             <button type="button" className="rail-label flex min-h-6 items-center gap-2 rounded-sm hover:bg-white/5"
              disabled={p.busy} aria-pressed={active} onClick={event => {
                const action=p.pointer.header(event.nativeEvent)
                if (action==='solo') p.patch(track,{soloed:!track.soloed})
                else if (action==='toggle_select') p.selectTrack(track.id,true)
                else if (action==='select') p.trackSettings(track.id)
              }}
              title="Track properties" {...keyboard} aria-description={[folderLabel,hint].filter(Boolean).join(' · ')} aria-label={'Track properties for ' + track.name}>
              <span className="track-count text-xs tabular-nums">{String(index + 1).padStart(2, '0')}</span>
              {track.id === p.doc.desktop?.trackId ? <LockKeyhole className="shrink-0 text-sky-400" size={13} aria-label="Locked desktop print"/>
                : <TrackType track={track}/>}
              <span className="truncate text-[13px] font-medium" title={track.name}>{track.name}</span>
            </button>
            <button type="button" className="track-fx" aria-label={'Track FX for '+track.name}
              aria-description={track.inserts?.bypass?'Channel effects bypassed':'Open channel effects and sends'}
              title={'Channel FX & sends · '+track.name} disabled={p.busy && !p.playing}
              data-state={track.inserts?.bypass?'bypassed':track.inserts?'active':'empty'}
              onClick={e=>p.openChannel(track.id,e.currentTarget)}>FX</button>
            </div>
            <div className="rail-controls flex items-center gap-1 max-md:flex-wrap">
              <button type="button" className="channel-toggle track-arm" disabled={p.busy||!!reason}
                aria-pressed={armed} aria-label={(p.splitInput?'Choose recording inputs for ':armed?'Disarm track ':'Arm track ')+track.name}
                title={reason||(p.splitInput?'Choose recording destinations':armed?'Disarm next take':'Layer next take · '+p.inputName)}
                aria-description={reason||p.inputName+' · '+(p.splitInput?'Choose destinations in Input settings':'Next take only')}
                onClick={()=>p.armTrack(track)}>{track.recordSafe?'Safe':'R'}</button>
              <Button size="icon-md" variant="success" className="channel-toggle" disabled={p.busy} aria-label={'Mute ' + track.name}
                active={track.muted} onClick={() => p.patch(track, { muted: !track.muted })}>M</Button>
              <Button size="icon-md" variant="warning" className="channel-toggle" disabled={p.busy} aria-label={'Solo ' + track.name}
                active={track.soloed} onClick={() => p.patch(track, { soloed: !track.soloed })}>S</Button>
              <div className="flex w-full min-w-0 md:flex-1"><Fader header name={track.name+' volume'} value={track.volume}
                disabled={p.busy} commit={volume=>p.patch(track,{volume})}/></div>
            </div>
            {count>1&&editable&&<button type="button" disabled={!laneAccess}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded border border-neutral-600 bg-neutral-900 text-xs text-sky-200 hover:bg-neutral-700"
              aria-label={'Manage lanes for '+track.name} aria-haspopup="dialog" title={'Manage '+count+' overlapping lanes'}
              onFocus={event=>{
                if(event.target.matches(':focus-visible')&&scroll.current&&rulerStack.current)
                  revealTrack(scroll.current,rulerStack.current,event.target)
              }}
              onClick={()=>browse(p.selected)}>
              <Layers3 size={15} aria-hidden/>{count}<span className="rail-label">lanes</span>
            </button>}
          </div>
          <div className="track-content relative" data-clip-row={index} style={mappedStyle(false)} {...laneHandlers} onContextMenu={e=>emptyContext(e,track)}>
            {track.clips.map((clip,i) => {
              const size = clip.length * p.scale / RATE
              const desktop=track.id===p.doc.desktop?.trackId
              const toggle=!desktop && !p.painting && !p.areas?.length
              // A native disabled button loses focus even for a brief save.
              // Keep that focus for Undo, but remove every interaction and
              // skip the button in Tab, arrow and F6 navigation until durable.
              return <button key={clip.id} disabled={p.busy && (!p.saving || p.playing || p.recording)}
                aria-disabled={p.busy || undefined} tabIndex={p.busy?-1:undefined}
                aria-label={clip.name + ' at ' + clock(clip.start) + (clip.locked?' · Locked':'') + (clip.groupId?' · Grouped':'') + (layout && count>1?' · Lane '+(layout.lanes[i]+1):'')}
                data-marquee-id={!desktop ? clip.id : undefined} data-reference-clip={desktop?clip.id:undefined}
                data-primary={clip.id===p.selected || undefined} data-frame={clip.start}
                aria-keyshortcuts={toggle?(laneAccess?'Shift+Enter Shift+F10':'Shift+Enter'):undefined}
                data-tool={editing&&!p.busy?p.tool:undefined}
                onContextMenu={event=>{
                  tool.cancel()
                  if(laneAccess&&event.button===2){event.preventDefault();browse(clip.id)}
                }}
                aria-description={track.name+(folderLabel?' · '+folderLabel:'')+' · Duration '+clock(clip.length)+(desktop?' · Locked desktop mix':'')+
                  (clip.level?.muted?' · Muted':'')+'. Left and right explore clips. Up and down change lanes or tracks. Enter selects.'+
                  (toggle?' Shift+Enter adds or removes this clip.':'')+(laneAccess?' Shift+F10 manages this lane.':'')}
                onFocus={event=>{
                  if (!p.busy && event.currentTarget.matches(':focus-visible') && scroll.current && rulerStack.current)
                    revealClip(scroll.current,rulerStack.current,event.currentTarget,space)
                }}
                onKeyDown={event=>{
                  if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode===229) return
                  if (p.busy) {
                    if (event.key==='Enter'||event.key===' ') event.preventDefault()
                    return
                  }
                  if (event.altKey || event.ctrlKey || event.metaKey) return
                  if(laneAccess&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){
                    event.preventDefault()
                    if(!event.repeat)browse(clip.id)
                    return
                  }
                  if (event.key==='Enter' && (event.shiftKey || event.repeat)) {
                    event.preventDefault()
                    if (toggle && event.shiftKey && !event.repeat) p.select(clip.id,true)
                    return
                  }
                  if (event.shiftKey || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return
                  event.preventDefault()
                  adjacentClip(event.currentTarget,event.key)?.focus({preventScroll:true})
                }}
                data-lane={layout && layout.lanes[i]+1} data-locked={clip.locked || undefined} data-grouped={!!clip.groupId || undefined}
                aria-pressed={p.selectedIds.has(clip.id)} className={'audio-clip absolute overflow-hidden text-left' + (clip.level?.muted ? ' opacity-50' : '')}
                style={{ ...laneStyle(i), '--x': clip.start * p.scale / RATE + 'px', '--size': size + 'px' } as Vars}
                {...(p.busy ? {onClick:(event:MouseEvent)=>event.stopPropagation()} :
                  editing ? tool.handlers(clip,()=>!!marquee.active.current || gestures.busyGesture()) :
                  clipHandlers(clip,index,()=>!!marquee.active.current || gestures.busyGesture()))}>
                <span className="absolute inset-x-0 top-0 truncate px-2 py-0.5 text-xs font-medium">{clip.locked && <LockKeyhole size={12} className="mr-1 inline" aria-hidden/>}{clip.groupId && <Link2 size={13} className="mr-1 inline" aria-hidden/>}{clip.level?.muted && 'Muted · '}{clip.name}</span>
                {/* Translate existing waveform pixels during the drag. Request
                    the new source window once, on commit, not on every move. */}
                <Waveform shift={slip && !slip.problem && previewDrag && !previewDrag.outside && previewDrag.ids.has(clip.id)
                    ? -previewDrag.delta*p.scale/RATE : undefined}
                  amplitude={gains.get(track.id)??1} clip={clip} display={display} left={left} right={right} scale={p.scale} sound={p.media.get(clip.asset)!} />
                {marks?.has(clip.id) && <i aria-hidden="true" className="razor-preview pointer-events-none absolute inset-0"
                  style={{backgroundImage:marks.get(clip.id)}}/>}
                {!editing && !p.painting && !p.areas?.length && p.selectedIds.has(clip.id) && !p.busy && size>=144 &&
                  !clip.locked && track.id!==p.doc.desktop?.trackId &&
                  <i aria-hidden="true" data-move-grip title="Drag up or down to change tracks, left or right to move in time"
                    className="absolute left-[48px] top-1/2 hidden size-[44px] -translate-y-1/2 touch-none items-center justify-center rounded-md bg-neutral-950/60 text-white pointer-coarse:flex">
                    <Move size={18}/>
                  </i>}
                {!editing && !p.painting && !p.areas?.length && p.selectedIds.size === 1 && !clip.locked && clip.id === p.selected && track.id !== p.doc.desktop?.trackId && !p.busy && size >= 64 && <>
                  {preview?.clip === clip && <i aria-hidden className={'trim-shade ' + preview.edge}
                    style={{ width: (preview.edge === 'trim-start' ? preview.frame - clip.start :
                      clip.start + clip.length - preview.frame) * p.scale / RATE }}/>}
                  <i aria-hidden className="trim-grip trim-start" {...grip(clip, 'trim-start')}/>
                  <i aria-hidden className="trim-grip trim-end" {...grip(clip, 'trim-end')}/>
                </>}
              </button>
            })}
            {p.painting && !p.busy && track.clips.length>0 && track.id!==p.doc.desktop?.trackId &&
              Array.from({length:count},(_,lane)=><div key={lane} aria-hidden="true"
                data-razor-lane={lane+1} data-paint={p.painting}
                className="absolute inset-x-0 z-10 cursor-crosshair border-y border-amber-300/45 bg-amber-200/5"
                style={{top:100*lane/count+'%',height:100/count+'%',touchAction:'pan-y pinch-zoom'}}
                {...painter.handlers(track,lane,gestures.busyGesture)}>
                <i hidden className={'pointer-events-none absolute inset-y-0 border-x-2 '+
                  (p.painting==='paint'?'border-amber-200 bg-amber-400/35':'border-red-200 bg-red-600/45')}/>
              </div>)}
            {ghost && ghost.rowDelta!=='new' && p.doc.tracks[index-ghost.rowDelta]?.clips.map((c,i)=>ghost.ids.has(c.id) &&
              <span key={c.id} aria-hidden="true" data-clip-preview={ghost.outside?'cancel':ghost.copy?'copy':'move'}
                className={'pointer-events-none absolute inset-y-2 z-10 truncate rounded border border-dashed px-2 py-1 text-xs '+
                  (ghost.outside?'border-rose-200 bg-rose-700/70':'border-sky-100 bg-sky-500/40')}
                style={{...(ghost.rowDelta?{}:laneStyle(i)),left:(c.start+ghost.delta)*p.scale/RATE, width:c.length*p.scale/RATE}}>
                {ghost.outside?'Cancel':ghost.copy?'Copy':'Move'} · {clock(Math.max(0,c.start+ghost.delta))}
              </span>)}
          </div>
        </div></Fragment>})}
        {p.recording && <div className="track-row flex">
          <div className="track-head sticky left-0 z-20 flex flex-col justify-center gap-2 bg-[#272023] px-3 text-sm text-red-300">
            <div className="flex items-center gap-1"><Mic size={16}/><span className="rail-label">Take</span> {p.doc.tracks.length + 1}</div>
            <meter aria-label="Input peak" className="w-full" value={p.peak} min="0" max="1" />
          </div>
          <div className="track-content relative" style={mappedStyle(false)}>
            <div className="record-region absolute inset-y-2 overflow-hidden" style={{ '--x': takeX + 'px' } as Vars}>
              {p.wave&&<RecordingWave wave={p.wave} frames={p.wave.frames} scale={p.scale}
                left={Math.max(0,Math.floor(left-takeX))} right={Math.ceil(right-takeX)}/>}
            </div>
          </div>
        </div>}
        <div className="flex flex-1">
          <div className="track-head sticky left-0 z-20 bg-[#1d1e20]">
            {!first && <button disabled={p.busy} className="add-track mt-2 flex w-full items-center justify-center gap-2 text-xs" onClick={p.addTrack} aria-label="Add track">
              <Plus size={19}/> <span className="rail-label">Add track</span></button>}
            {!first && !p.recording && <button disabled={p.busy} className="add-track mt-1 flex w-full items-center justify-center gap-2 text-xs"
              onClick={p.inputSettings} aria-label="Set up input monitoring" title="Set up input monitoring">
              <Headphones size={18}/> <span className="rail-label">Monitor</span></button>}
            {!first && !p.recording && <button disabled={p.busy} className="add-track mt-1 flex w-full items-center justify-center gap-2 text-xs"
              onClick={()=>p.manageTracks()} aria-label="Organize tracks" title="Manage tracks, folders and spacers">
              <FolderTree size={18}/> <span className="rail-label">Organize</span></button>}
          </div>
          <div className="track-content relative" style={mappedStyle(false)} {...laneHandlers} onContextMenu={e=>emptyContext(e)}>
            {!first && !p.recording && <div data-new-clip-row className="absolute inset-x-0 top-0 h-20">
              {ghost && <div data-new-clip-preview={creating?full?'full':beforeStart?'before':ghost.copy?'copy':'move':'available'}
                className={'pointer-events-none flex h-full items-center rounded border border-dashed text-xs '+
                  (full||beforeStart?'border-amber-400 bg-amber-950/50 text-amber-100':
                    creating?'border-sky-200 bg-sky-700/50 text-white':'border-neutral-500 text-neutral-300')}>
                <div className="sticky left-[calc(var(--head)+8px)] px-1">
                  {full?'32-track limit · Choose an existing track':
                    (ghost.copy?'Copy':'Move')+' to '+ghost.rows+' new track'+(ghost.rows===1?'':'s')}
                  {creating && !full && <div className="tabular-nums">{beforeStart?'Before timeline':clock(ghost.anchor+ghost.delta)}</div>}
                </div>
              </div>}
            </div>}
          </div>
        </div>
        {painted && <div aria-hidden="true" className="range-shade pointer-events-none absolute inset-y-0"
          data-mode={painted.mode} style={{left:'calc(var(--head) + '+painted.from*p.scale/RATE+'px)',
            width:(painted.to-painted.from)*p.scale/RATE}}/>}
        <div ref={marquee.box} data-marquee hidden aria-hidden="true"
          className="pointer-events-none absolute z-10 border border-sky-200 bg-sky-400/20"/>
        <div className="cursor-line pointer-events-none absolute inset-y-0 z-10"/>
      </div>
    </div>
    {first && <div className="empty-stage pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center px-3 text-center">
      <div className="empty-actions pointer-events-auto flex flex-col items-center">
        <div className="empty-graphic" aria-hidden="true">
          {[8,18,11,29,16,32,48,24,16,34,59,40,22,36,27,13,21,10,6].map((h,i) =>
            <i key={i} style={{ '--bar': h + 'px' } as Vars}/>)}
        </div>
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Start your first track</h1>
        <p className="mt-1 text-[13px] text-zinc-400">Keep Studio visible while recording.</p>
        <div className="mt-5 flex items-center gap-2">
          <button className="action secondary !px-3" aria-label="Set up input monitoring" title="Set up input monitoring"
            disabled={p.busy} onClick={p.inputSettings}><Headphones size={18}/></button>
          <button className="action primary" disabled={p.busy} onClick={p.record}><Mic size={17}/> Record</button>
          <button className="action secondary" disabled={p.busy} onClick={p.importAudio}><Music2 size={17}/> Import audio</button>
        </div>
        <button className="action secondary start-pattern mt-2" onClick={p.instrument} disabled={p.busy}>
          <Piano size={17}/> Instruments & drums
        </button>
        <button className="action secondary mt-2" onClick={p.addTrack} disabled={p.busy}>
          <Plus size={17}/> Create & recent versions
        </button>
        <div className="mt-2 flex items-center text-sky-300">
          <button className="text-choice" disabled={p.busy} onClick={p.openProject}>
            <FolderOpen size={16}/> Open project
          </button>
          <button className="text-choice" disabled={p.busy} onClick={p.desktopOverdub}>
            <Monitor size={16}/> Overdub from desktop
          </button>
        </div>
      </div>
    </div>}
  </section>
}

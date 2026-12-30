import { calculateGridInterval, resolveVisualGrid } from '../../src/utils/snapToGrid'
import { meterAt, sectionStep, type MeterMap } from '../metronome/meterMap'
import { frameAt, stepAt, tempoAt, unitsAt, type TempoMap } from '../metronome/tempoMap'
import { FRAME_LIMIT, RATE } from '../session'

export const divisions = ['bar', 'beat', '1/2', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32', '1/64'] as const
export type Division = typeof divisions[number]
export interface Grid {
  map?: TempoMap
  meters?: MeterMap
  tempo: number
  meter: { numerator: number; denominator: number }
  division: Division
  snap: boolean
  musical: boolean
}

// For all supported divisions the desktop interval at 48 kHz is an
// integer ratio of frames to tempo in tenths. Recover that ratio once so
// an exact half-sample tie rounds up, even at a late seek or on a triplet.
function period(grid: Grid, division: Division) {
  const tempo = Math.round(grid.tempo * 10)
  return { tempo, numerator: Math.round(calculateGridInterval(grid.tempo, grid.meter, division) * RATE * tempo) }
}

export function gridFrame(frame: number, grid: Grid) {
  if (grid.snap && grid.map && grid.meters) {
    const s=meterAt(grid.meters,frame)
    const {numerator}=period({...grid,meter:s},grid.division)
    const u=unitsAt(grid.map,frame)
    const lower=s.units+Math.max(0,Math.floor((u-s.units)/numerator))*numerator
    const upper=Math.min(lower+numerator,unitsAt(grid.map,s.until))
    frame=frameAt(grid.map,u-lower<upper-u ? lower : upper)
  } else if (grid.snap) {
    const { tempo, numerator } = period(grid, grid.division)
    frame = grid.map ? frameAt(grid.map,Math.round(unitsAt(grid.map,frame)/numerator)*numerator)
      : Math.round(frame * tempo / numerator) * numerator / tempo
  }
  return Math.max(0, Math.min(FRAME_LIMIT, Math.round(frame)))
}

export function nextGridFrame(frame: number, grid: Grid, direction: number, byBar: boolean) {
  if(grid.map && grid.meters) {
    // Going backward from the downbeat must use the preceding meter.
    if(direction<0 && frame<=0) return 0
    const at=direction>0 ? frame : frame-1
    const s=meterAt(grid.meters,at)
    const {numerator}=period({...grid,meter:s},byBar?'bar':grid.division)
    const step=sectionStep(grid.map,s,at,numerator)+(direction>0?1:0)
    return Math.max(0,Math.min(FRAME_LIMIT,s.until,frameAt(grid.map,s.units+step*numerator)))
  }
  const { tempo, numerator } = period(grid, byBar ? 'bar' : grid.division)
  if (grid.map) {
    const next=direction>0 ? stepAt(grid.map,frame,numerator)+1 : stepAt(grid.map,frame-1,numerator)
    return Math.max(0,Math.min(FRAME_LIMIT,frameAt(grid.map,next*numerator)))
  }
  const next = direction > 0 ? Math.ceil((frame + .5) * tempo / numerator)
    : Math.ceil((frame - .5) * tempo / numerator) - 1
  return Math.max(0, Math.min(FRAME_LIMIT, Math.round(next * numerator / tempo)))
}

export function bars(frame: number, grid: Grid) {
  if(grid.map && grid.meters) {
    const s=meterAt(grid.meters,frame)
    const ticks=sectionStep(grid.map,s,frame,s.beat/100)
    const beats=Math.floor(ticks/100)
    return [s.bar+Math.floor(beats/s.numerator),beats%s.numerator+1,String(ticks%100).padStart(2,'0')].join('.')
  }
  const { tempo, numerator } = period(grid, 'beat')
  const ticks = grid.map ? stepAt(grid.map,frame,numerator/100)
    : Math.ceil((frame + .5) * 100 * tempo / numerator) - 1
  const beats = Math.floor(ticks / 100)
  const n = grid.meter.numerator
  return [Math.floor(beats / n) + 1, beats % n + 1, String(ticks % 100).padStart(2, '0')].join('.')
}

export function gridLines(grid: Grid, scale: number) {
  const { visualInterval, barInterval } = resolveVisualGrid(grid.tempo, grid.meter, grid.division,
    { pixelsPerSecond: scale, minPixelsPerGrid: 14 })
  // Desktop limits its scale to at least 1 px/s. Portable Fit can go to .04.
  const group = (sec: number, min: number) => sec * 2 ** Math.max(0, Math.ceil(Math.log2(min / (sec * scale))))
  return { barInterval, major: group(barInterval, 52), minor: group(visualInterval, 14) }
}

const preferenceKey='openstudio.grid.v1'
type Display=Pick<Grid,'division'|'snap'|'musical'>
export function readDisplay():Display {
  try {
    const value=JSON.parse(localStorage.getItem(preferenceKey) ?? 'null')
    if (value && divisions.includes(value.division) && typeof value.snap==='boolean' && typeof value.musical==='boolean')
      return {division:value.division,snap:value.snap,musical:value.musical}
  } catch { /* Invalid or unavailable device preference. */ }
  return {division:'beat',snap:false,musical:false}
}
export function saveDisplay({division,snap,musical}:Display) {
  try { localStorage.setItem(preferenceKey,JSON.stringify({division,snap,musical})) }
  catch { /* Private browsing can disallow device preferences. */ }
}

export interface ViewOptions { follow:boolean; enlargement:number }
export function readViewport():ViewOptions {
  try {
    const v=JSON.parse(localStorage.getItem('openstudio.viewport.v1') ?? 'null')
    if (v && typeof v.follow==='boolean' && [0,1,2,3].includes(v.enlargement))
      return {follow:v.follow,enlargement:v.enlargement}
  } catch { /* Preferences are optional. */ }
  return {follow:true,enlargement:0}
}
export function saveViewport(options:ViewOptions) {
  try { localStorage.setItem('openstudio.viewport.v1',JSON.stringify(options)) }
  catch { /* Session-only preferences when storage is blocked. */ }
}

// Intersect tempo and meter runs inside the viewport. A tempo change preserves
// phase, while a new meter sets a new origin even inside a partial bar.
export function mappedLines(map:TempoMap, division:Division, meter:Grid['meter'], scale:number, left:number, right:number, meters?:MeterMap) {
  const labels:{x:number;bar:number}[]=[]
  const marks:number[]=[]
  const first=Math.max(0,Math.floor(left*RATE/scale))
  const end=Math.min(FRAME_LIMIT,Math.ceil(right*RATE/scale))
  const boundaries=new Set([first,end])
  for(const run of [map,meters??[]]) for(const p of run)
    if(p.frame>first && p.frame<end) boundaries.add(p.frame)
  const edges=Array.from(boundaries).sort((a,b)=>a-b)
  for (let i=1;i<edges.length;i++) {
    const start=edges[i-1],stop=edges[i]
    const section=meters && meterAt(meters,start)
    const tempo=tempoAt(map,start),origin=section?.units??0
    const view={tempo,division,meter:section??meter,snap:true,musical:true}
    const {numerator:bar}=period(view,'bar')
    const {major,minor}=gridLines(view,scale)
    const low=unitsAt(map,start)-origin, high=unitsAt(map,stop)-origin
    for(const interval of [major,minor]) {
      const spacing=Math.max(1,Math.round(interval*RATE*tempo*10))
      for(let u=Math.ceil(low/spacing)*spacing;u<high;u+=spacing) {
        const x=frameAt(map,origin+u)*scale/RATE
        if(interval===major) {
          if(!labels.length || x-labels[labels.length-1].x>=51)
            labels.push({x,bar:(section?.bar??1)+Math.round(u/bar)})
        } else if(!marks.length || x-marks[marks.length-1]>=13) marks.push(x)
      }
      if (major===minor) break
    }
  }
  const line=(xs:number[],color:string)=>xs.length
    ? 'linear-gradient(90deg,transparent,'+xs.map(x=>{
        const pos=x-left
        return `transparent ${pos}px,${color} ${pos}px,${color} ${pos+1}px,transparent ${pos+1}px`
      }).join(',')+',transparent)' : 'none'
  const major=line(labels.map(l=>l.x),'#ffffff28')
  const minor=line(marks,'#ffffff12')
  return { labels, major, minor }
}

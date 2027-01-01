import { Timer } from 'lucide-react'
import { clock, RATE } from '../session'
import { rangeSeconds } from '../stream/range'
import { tempoAt, type TempoMap, type TempoMarker } from './tempoMap'

export function TempoLane({markers,map,scale,open,seek,frame,busy}:{
  markers:TempoMarker[]; map:TempoMap; scale:number; open():void; seek(frame:number):void; frame:number; busy:boolean
}) {
  const groups:{x:number;marker:TempoMarker;count:number}[]=[]
  for(const marker of markers) {
    const x=marker.frame*scale/RATE
    const prev=groups[groups.length-1]
    if(prev && x-prev.x<62) prev.count++
    else groups.push({x,marker,count:1})
  }
  const active=tempoAt(map,frame)
  return <div className="flex border-b border-neutral-950 bg-neutral-800">
    <button className="track-head sticky left-0 z-20 flex min-h-(--touch) items-center justify-center gap-2 bg-neutral-800 px-2 text-xs text-sky-300 hover:bg-neutral-700"
      type="button" disabled={busy} aria-label="Edit tempo map" title="Tempo map" onClick={open}>
      <Timer size={14}/><span className="font-mono tabular-nums" aria-label="Current BPM">{active}</span><span className="rail-label">BPM</span>
    </button>
    <div className="relative w-(--timeline) overflow-hidden bg-neutral-900">
      {groups.map(({marker,x,count},i)=><button key={marker.id} disabled={busy}
        aria-label={count>1?'Open '+count+' tempo changes near '+clock(marker.frame):'Jump to tempo change at '+rangeSeconds(marker.frame)+' seconds'}
        className="absolute inset-y-0 truncate border-l-2 border-sky-400 bg-sky-500/10 px-1 text-left font-mono text-xs text-sky-200 hover:bg-sky-500/30"
        title={clock(marker.frame)+' · '+marker.tempo+' BPM'} onClick={()=>count>1?open():seek(marker.frame)}
        style={{left:x,width:Math.min(95,(groups[i+1]?.x??Infinity)-x)}}>
        {count>1?count+' changes':marker.tempo+' BPM'}
      </button>)}
    </div>
  </div>
}

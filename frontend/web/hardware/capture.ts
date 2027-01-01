import {FRAME_LIMIT,RATE,uid,type Session} from '../session'
import {checkTempoMarkers,tempoAtPosition,TEMPO_LIMIT,validMarkerTempo} from '../metronome/tempoMap'

export interface Take {beats:number;ms:number[]}
export const emptyTake=():Take=>({beats:0,ms:[]})

// An interval is complete only when both bounding clocks have arrived.
// Starting from the first pulse also works on clock sources without Start.
export class ClockRecorder{
  private start=0
  private last=0
  private count=0
  private result:Take=emptyTake()
  constructor(private readonly stride:1|4){}
  receive(status:number,stamp:number){
    if(status===252) return {take:this.result,done:true}
    if(status===250 || status===251){
      this.count=0
      this.result=emptyTake()
      return {take:this.result,done:false}
    }
    if(status!==248) return
    if(!Number.isFinite(stamp)||stamp<0 || (this.count && (stamp<this.last || stamp-this.last>420)))
      throw Error('Clock interrupted. Check the input and capture again.')
    this.last=stamp
    if(!this.count) this.start=stamp
    const n=this.count++
    if(n%(24*this.stride)) return
    if(!n) return {take:this.result,done:false}
    const duration=stamp-this.start-(this.result.ms.at(-1)??0)
    if(duration<this.stride*198 || duration>this.stride*6010)
      throw Error('Clock rate outside 10–300 BPM or timing data missing.')
    this.result={beats:n/24,ms:[...this.result.ms,stamp-this.start]}
    return {take:this.result,done:this.result.ms.length===254}
  }
}

function rounded(rate:number){
  return Math.max(10,Math.min(300,Math.round(rate*10)/10))
}
export function meanTempo(take:Take){
  return rounded(60000*take.beats/take.ms[take.ms.length-1])
}

export function importClock(doc:Session,at:number,take:Take,mode:'mean'|'map'){
  const stride=take.beats/take.ms.length
  if(!Number.isSafeInteger(at)||at<0||![1,4].includes(stride)||take.ms.length>254)
    throw Error('Capture a complete interval first.')
  let previous=0
  for(const time of take.ms){
    if(!Number.isFinite(time)||time-previous<stride*198||time-previous>stride*6010)
      throw Error('Invalid clock interval.')
    previous=time
  }
  const original=doc.tempoMarkers??[]
  const points=original.slice()
  const changes:typeof original=[]
  let elapsed=0
  const durations=mode==='mean'?[previous]:take.ms
  for(const ms of durations){
    const beats=mode==='mean'?take.beats:stride
    const rate=rounded(60000*beats/(ms-elapsed))
    if(!validMarkerTempo(rate)) throw Error('Invalid MIDI clock rate.')
    const frame=at+Math.round(elapsed*RATE/1000)
    if(changes.at(-1)?.tempo!==rate) changes.push({frame,tempo:rate,id:uid()})
    // Carry rounding error into the next beat instead of drifting by a
    // fraction of a frame or a fraction of a BPM on each change.
    elapsed+=60000*beats/rate
  }
  const end=at+Math.round(elapsed*RATE/1000)
  if(end>=FRAME_LIMIT) throw Error('This passage extends beyond the session.')
  if(original.some(m=>m.frame>=at && m.frame<end))
    throw Error('A tempo marker already exists in this passage. Move the playhead or remove that marker first.')
  const restore=tempoAtPosition(doc,end)
  if(restore!==changes.at(-1)?.tempo&&!original.some(m=>m.frame===end))
    changes.push({frame:end,tempo:restore,id:uid()})
  if(points.length+changes.length>TEMPO_LIMIT) throw Error('Use a shorter passage or average tempo.')
  const tempoMarkers=[...points,...changes].sort((a,b)=>a.frame-b.frame)
  checkTempoMarkers(tempoMarkers,FRAME_LIMIT)
  return {doc:{...doc,tempoMarkers},end,count:changes.length}
}

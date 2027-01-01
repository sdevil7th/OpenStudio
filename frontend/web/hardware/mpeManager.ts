import {controlBytes} from '../instruments/midi'
import {controlLanes as lanes,defaults as initial,type Lane} from '../instruments/controllerLanes'
import {reserveDamper,type Attack} from '../instruments/mpe'

export type ZoneLayer={
  left:number;right:number;notes:Attack[]
  points:{frame:number;lane:Lane;value:number}[]
}
type State={values:typeof initial;playing:number}
type Change={frame:number;state:State;present?:boolean;point?:ZoneLayer['points'][number]
  delta?:number;latch?:number;lift?:boolean}

// All members of one MPE zone hear one manager. Compare sounding layers
// after applying every change at the same frame, before scheduling any
// output. A resting layer must never overwrite another layer's controls.
export function manager(layers:ZoneLayer[],channel:number,program:number,
  put:(frame:number,data:number[])=>void){
  const changes:Change[]=[]
  for(const {left,right,notes,points} of layers){
    const state={values:{...initial},playing:0}
    changes.push({frame:left,state,present:true},{frame:right,state,present:false})
    const pedal:{at:number;value:number}[]=[]
    for(const point of points){
      if(point.frame<=left)state.values[point.lane]=point.value
      else changes.push({frame:point.frame,state,point})
      if(point.lane==='damper')pedal.push({at:point.frame,value:point.value})
    }
    reserveDamper(notes,pedal,right)
    for(const {start,end,heldUntil} of notes){
      changes.push({frame:start,state,delta:1})
      if(heldUntil===undefined)changes.push({frame:end,state,delta:-1})
      else{
        changes.push({frame:end,state,latch:1})
        changes.push({frame:heldUntil,state,latch:-1,delta:-1,lift:true})
      }
    }
  }
  changes.sort((a,b)=>a.frame-b.frame)
  const present=new Set<State>(),previous={...initial}
  let sounding=0,latched=0,started=false
  const conflict=(lane:Lane)=>Error('Overlapping MPE clips need different '+lane+
    ' values on the same manager. Match their controls or move one clip to a separate track and MPE zone.')
  for(let i=0;i<changes.length;){
    const frame=changes[i].frame
    let lift=false
    do{
      const {state,present:enter,point,delta,latch,lift:release}=changes[i++]
      if(enter===true)present.add(state)
      if(enter===false)present.delete(state)
      if(point)state.values[point.lane]=point.value
      if(delta){state.playing+=delta;sounding+=delta}
      if(latch)latched+=latch
      if(release)lift=true
    }while(changes[i]?.frame===frame)

    // Preserve CC chase through rests in a single clip. With multiple
    // resting layers defer the next decision until one starts playing.
    let target:typeof initial|undefined
    for(const state of present){
      if(!state.playing && (sounding || present.size>1))continue
      if(target){
        for(const lane of lanes)if(state.values[lane]!==target[lane])throw conflict(lane)
      }else target=state.values
    }
    const set=(lane:Lane,value:number)=>{
      put(frame,controlBytes({lane,value,step:0},channel))
      previous[lane]=value
    }
    // A clip-end reset releases its held strings before re-pedalling. It
    // cannot release them without also dropping another layer's held tail.
    if(lift&&(!target||target.damper>=64)){
      if(latched)throw conflict('damper')
      set('damper',0)
    }
    if(!target&&present.size)continue
    if(target&&!started&&program)put(frame,[0xc0|channel,program-1])
    for(const lane of lanes){
      const extra=lane!=='bend'&&lane!=='expression'
      if(!target&&!extra)continue
      const value=(target??initial)[lane]
      if(value!==previous[lane] || !started&&!extra)set(lane,value)
    }
    started=!!target
  }
}

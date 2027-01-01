import type {PadPosition} from '../../src/components/builtin/StudioMotionPad'
import type {FretTechnique} from './stringInput'

export type PlayingControls=Readonly<{expression:number;pressure:number;pedal:number}>
export type TakeControls=PlayingControls & Readonly<{
  bend:number;modulation:number;colour:number;soft:boolean;sostenuto:boolean
}>
export const atRest:TakeControls={
  expression:127,pressure:0,pedal:0,bend:0,modulation:0,colour:64,soft:false,sostenuto:false,
}

export const pressureLabel=(model:number)=>model===4||model===5?'Breath':
  model===1||model===2||model===6?'Bow pressure':model===8||model===11?'Drive':'Pressure'

export const pedalMatches=(level:number,full:boolean)=>full?level>=64:level>0&&level<64

export type PlayStart={
  frets:boolean
  octave:number
  velocity:number
  technique:FretTechnique
  hat:number
  pad?:PadPosition
  controls:PlayingControls
}

// Capture the control positions, never the previous performance. Bend
// springs back, sostenuto owns an old set of keys, and per-key pressure
// starts with a new finger. Don't add empty lanes to an untouched take.
export function initialControls({expression,pressure,pedal}:PlayingControls,send:(data:Uint8Array)=>void) {
  if(expression!==127)send(Uint8Array.of(176,11,expression))
  if(pressure)send(Uint8Array.of(208,pressure))
  if(pedal)send(Uint8Array.of(176,64,pedal))
}

// An ordinary take shares expression lanes across split keyboards.
// Non-grand sustain instead extends notes on its own MIDI channel, so
// the visible switch mirrors only the touch keyboard (channel one).
export function followControl(current:TakeControls,data:Uint8Array,grand:boolean):TakeControls {
  const [status,id,value]=data
  const kind=status>>>4
  if(id>127 || value>127 || !(data.length===3 || (kind===13 && data.length===2)))return current
  if(kind===13)return {...current,pressure:id}
  if(kind===14)return {...current,bend:(value<<7)+id-8192}
  if(kind!==11)return current
  const local=(status&15)===0
  switch(id){
    case 1:return {...current,modulation:value}
    case 11:return {...current,expression:value}
    case 64:return grand||local?{...current,pedal:value}:current
    case 66:return grand?{...current,sostenuto:value>=64}:current
    case 67:return {...current,soft:value>=64}
    case 74:return {...current,colour:value}
    case 120:case 123:
      return grand||local?{...current,pedal:0,sostenuto:!local&&current.sostenuto}:current
    case 121:return local||grand?atRest:{...atRest,pedal:current.pedal}
    default:return current
  }
}

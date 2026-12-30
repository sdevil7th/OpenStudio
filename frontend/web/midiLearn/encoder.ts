// Explicit, per-binding formats. A single CC value is ambiguous across devices.
export const formats = {
  offset: 'Binary offset',
  twos: 'Two’s complement',
  signed: 'Sign-magnitude',
  ones: 'One’s complement',
}
export type Format=keyof typeof formats
// MIDI values expected for a single positive and negative tick.
export const examples:Record<Format,[number,number]>={
  offset:[65,63],twos:[1,127],signed:[1,65],ones:[1,126],
}
export const steps=[.1,.5,1,2,5]
export interface Encoder { format:Format; step:number; reverse:boolean; accelerated:boolean }
export const standard:Encoder={format:'offset',step:1,reverse:false,accelerated:false}

export function validEncoder(value:unknown):value is Encoder {
  if(!value || typeof value!=='object' || Array.isArray(value)) return false
  const v=value as Partial<Encoder>
  return Object.keys(v).length===4 && typeof v.format==='string' && Object.hasOwn(formats,v.format) &&
    typeof v.step==='number' && steps.includes(v.step) && typeof v.reverse==='boolean' && typeof v.accelerated==='boolean'
}

// The caller supplies an already validated 7-bit CC value.
export function ticks(format:Format,value:number) {
  switch(format) {
    case 'offset':return value-64
    case 'twos':return value<64 ? value : value-128
    case 'signed':return value<64 ? value : 64-value
    case 'ones':return value<64 ? value : value-127
  }
}
export function movement(config:Encoder,value:number) {
  const n=ticks(config.format,value)
  if(n===0) return 0
  return (config.reverse?-1:1)*(config.accelerated?n:Math.sign(n))*config.step
}
export function stepLabel(config:Encoder) {
  return formats[config.format]+' · '+config.step+'%'+(config.reverse?' · reversed':'')+
    (config.accelerated?' · accelerated':'')
}

// One step is in displayed percentage points, independent of pan/width range.
// Anchor the accumulated tick count to the original value to avoid rounding
// drift or a history entry when a gesture comes back exactly to its start.
export class EncoderMove {
  private offset=0
  constructor(private base:number) {}
  move(kind:'level'|'width'|'balance',delta:number) {
    this.offset+=Math.round(delta*10)
    const value=this.base+this.offset/1000
    const bound=Math.min(kind==='width'?2:1,Math.max(kind==='balance'?-1:0,value))
    if(bound!==value) {
      this.base=bound
      this.offset=0
    }
    return bound
  }
}

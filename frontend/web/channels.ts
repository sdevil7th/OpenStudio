import type { Track } from './session'

export interface Send {
  pan?: number
  phase?: boolean
  bus: number
  gain: number
  pre: boolean
  preFx?: true
  muted: boolean
}
export interface Inserts {
  width: number
  drive: number
  mix: number
  bypass: boolean
}
export interface ChannelProcessing { mainOff?:boolean; sends?:Send[]; inserts?:Inserts }
export const clean:Inserts={width:1,drive:0,mix:1,bypass:false}

function strict(value:unknown,keys:string[],optional:string[]=[]):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).every(k=>keys.includes(k) || optional.includes(k)) && keys.every(k=>Object.prototype.hasOwnProperty.call(value,k))
}
function range(n:unknown,max=1) {return typeof n==='number' && n>=0 && n<=max}

export function checkProcessing(channel:{mainOff?:unknown;bus?:unknown;sends?:unknown;inserts?:unknown},hasBuses=true) {
  if(channel.mainOff!==undefined && typeof channel.mainOff!=='boolean') throw Error('Invalid main output.')
  const {inserts,sends}=channel
  if(inserts!==undefined && (!strict(inserts,['width','drive','mix','bypass']) ||
    !range(inserts.width,2) || !range(inserts.drive) || !range(inserts.mix) || typeof inserts.bypass!=='boolean'))
    throw Error('Invalid channel effects.')
  if(sends===undefined) return
  if(!hasBuses || !Array.isArray(sends) || !sends.length || sends.length>4)
    throw Error('Choose up to four separate group sends.')
  const used=new Set([channel.bus])
  for(const route of sends) {
    if(!strict(route,['bus','gain','pre','muted'],['pan','phase','preFx']) ||
      (route.phase!==undefined && typeof route.phase!=='boolean') ||
      (route.pan!==undefined && (typeof route.pan!=='number' || !(route.pan>=-1 && route.pan<=1))) || !Number.isInteger(route.bus) ||
      !range(route.bus,3) || used.has(route.bus) || !range(route.gain) ||
      (route.preFx!==undefined && (route.preFx!==true || !route.pre)) ||
      typeof route.pre!=='boolean' || typeof route.muted!=='boolean')
      throw Error('Invalid send. Each group can receive the channel only once.')
    used.add(route.bus)
  }
}

export const feeds=(track:Track,bus:number)=>track.bus===bus || !!track.sends?.some(s=>s.bus===bus)

// Dual mono rational waveshaping after mid/side width. Wet and dry have
// identical latency. No history, so seeking, punch and batch exports start
// on the same sample without a hidden preroll.
export function channelSample(a:number,b:number,width:number,drive:number,mix:number) {
  if(mix===0) return a
  const expanded=a+(a-b)*((width-1)*.5)
  const k=drive*12
  const shaped=drive===0?expanded:expanded*(1+k)/(1+k*Math.abs(expanded))
  return a+(shaped-a)*mix
}

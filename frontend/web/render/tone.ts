import {checkFinish,type Finish} from '../../src/utils/masterFinish'
// Shared by the monitor, offline worker and matched audition. No DOM or storage here.
export const masters={
  Neutral:{low:0,high:0,drive:0,description:'No color. Prepare a WAV for peak normalization alone.'},
  Warm:{low:1.5,high:-.75,drive:.55,description:'Low shelf lift, softer highs and saturation.'},
  Presence:{low:-1,high:1.5,drive:.3,description:'High shelf lift, reduced bass and gentle saturation.'},
  Balance:{low:.5,high:.6,drive:.28,description:'Light lift at both ends with a gentle soft knee.'},
  Punch:{low:2,high:.8,drive:.85,description:'Bass emphasis with stronger peak rounding.'},
  Air:{low:0,high:2.5,drive:0,description:'High shelf without saturation.'},
  Focus:{low:-2,high:-1.4,drive:.2,description:'Less bass and air around the midrange.'},
  Tape:{low:.8,high:-2,drive:1,description:'Dark top end with the strongest saturation.'},
}
export type MasterStyle=keyof typeof masters
export interface Tone {finish?:Finish;style:MasterStyle; amount:number; low:number; high:number; bypass:boolean}
export const defaultTone:Tone={style:'Warm',amount:50,low:0,high:0,bypass:false}
export function checkTone(raw:unknown):asserts raw is Tone {
  const t=raw as Tone
  if(t?.finish!==undefined) checkFinish(t.finish)
  if(!t || Object.keys(t).length!==(t.finish?6:5) || typeof t.style!=='string' || !Object.prototype.hasOwnProperty.call(masters,t.style) ||
     typeof t.bypass!=='boolean' || !Number.isInteger(t.amount)||t.amount<0||t.amount>100 ||
     ![t.low,t.high].every(v=>Number.isInteger(v)&&Math.abs(v)<=6)) throw Error('Invalid master tone.')
}

// Three coefficients travel with the regular five-millisecond mixer ramp.
// EQ trims in dB remain independent of preset intensity.
export function toneGains(t?:Tone){
  if(!t||t.bypass) return [0,0,0]
  if(t.finish) return [0,0,t.finish.bypass?0:1]
  const shape=masters[t.style], amount=t.amount/100
  return [10**((t.low+shape.low*amount)/20)-1,10**((t.high+shape.high*amount)/20)-1,shape.drive*amount]
}
const bass=1-Math.exp(-2*Math.PI*220/48000), air=1-Math.exp(-2*Math.PI*4200/48000)
export class ToneFilter {
  low=0
  smooth=0
  sample(x:number,g:ArrayLike<number>,i=0){
    this.low+=bass*(x-this.low)
    this.smooth+=air*(x-this.smooth)
    const y=x+g[i]*this.low+g[i+1]*(x-this.smooth), drive=g[i+2]
    return drive ? Math.tanh(drive*y)/drive : y
  }
}

// Compare relative energy, so turning up the reference cannot change the suggestion.
export function toneMatch(mix:Float32Array[],reference:Float32Array[]){
  function bands(planes:Float32Array[]){
    let lo=0,hi=0,total=0,count=0
    for(const plane of planes){
      let low=0,smooth=0
      for(const x of plane){
        low+=bass*(x-low)
        smooth+=air*(x-smooth)
        lo+=low*low;hi+=(x-smooth)**2;total+=x*x;count++
      }
    }
    if(!count||!Number.isFinite(total)||total/count<1e-8) throw Error('Choose a window with audible material in both files.')
    return [lo/total,hi/total]
  }
  const a=bands(mix),b=bands(reference)
  const db=(i:number)=>Math.round(Math.max(-6,Math.min(6,10*Math.log10((b[i]+1e-6)/(a[i]+1e-6)))))
  return {low:db(0),high:db(1)}
}

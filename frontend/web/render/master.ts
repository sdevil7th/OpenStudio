import {MasterMeter,deliveryGain,readMaster,type Delivery} from './masterMeter'
import {StereoFinish,type Finish} from '../../src/utils/masterFinish'
import {PageMixer} from '../stream/render'
import {end,RATE,type Sound} from '../session'
import type {Snapshot} from '../library'
import type {RenderItem} from './plan'
import {writeAudio} from './write'

import {checkTone, ToneFilter,toneGains,type MasterStyle} from './tone'
const ceiling=-1

// The two passes share the regular 24-bit writer. Reset the auditionFilters only
// at the start of each pass. Keep at most twelve seconds for comparison.
export async function masterPrint(wasm:WebAssembly.Module,state:Snapshot,style:MasterStyle,amount:number,
    cursor:number,progress?:(fraction:number)=>void,low=0,high=0,finish?:Finish,delivery?:Delivery) {
  const meter=delivery&&finish?new MasterMeter():undefined
  let measuredGain:number|undefined
  const tail=finish?.space&&delivery?.tail?delivery.tail*RATE:0
  const frames=end(state.doc)
  const tone={style,amount,low,high,bypass:false,...(finish?{finish}:{})}
  checkTone(tone)
  const gains=toneGains(tone)
  function channel(){
    const filter=new ToneFilter()
    return (x:number)=>filter.sample(x,gains)
  }
  if(!Number.isSafeInteger(cursor)||cursor<0||!frames) throw Error('Choose a valid preset and playable mix.')
  const size=Math.min(frames,12*RATE), at=Math.min(cursor,frames-size)
  const pair=():Sound=>[new Float32Array(size),new Float32Array(size)]
  const dry=pair(),wet=pair()
  let pass=0,peak=0
  class Print extends PageMixer {
    stereo?:StereoFinish
    auditionFilters=[channel(),channel()]
    override async page(start:number,stop:number,item?:RenderItem){
      if (!start) {
        this.auditionFilters=[channel(),channel()]
        if(finish) this.stereo=new StereoFinish(finish,state.doc.tempo??120)
        pass++
        if(pass===2 && peak<.0001) throw Error('The mix is silent or too quiet to normalize safely.')
      }
      const page=await super.page(start,stop,item)
      if(this.stereo){
        for(let i=0;i<page.left.length;i++){
          const l=page.left[i],r=page.right[i],j=start+i-at
          this.stereo.sample(l,r,gains[2])
          const fade=tail?Math.min(1,(frames+tail-start-i-1)/(RATE*.15)):1
          page.left[i]=this.stereo.left*fade;page.right[i]=this.stereo.right*fade
          if(pass===1){
            meter?.read(page.left[i],page.right[i])
            peak=Math.max(peak,Math.abs(page.left[i]),Math.abs(page.right[i]))
            if(j>=0&&j<size){dry[0][j]=l;dry[1][j]=r;wet[0][j]=page.left[i];wet[1][j]=page.right[i]}
          }
        }
        return page
      }
      for (const [ch,pcm] of [page.left,page.right].entries()) {
        const first=Math.max(at,start),last=Math.min(at+size,start+pcm.length)
        if(pass===1 && last>first) dry[ch].set(pcm.subarray(first-start,last-start),first-at)
        const process=this.auditionFilters[ch]
        for(let i=0;i<pcm.length;i++) {
          pcm[i]=process(pcm[i])
          if (pass===1) peak=Math.max(peak,Math.abs(pcm[i]))
        }
        if(pass===1 && last>first) wet[ch].set(pcm.subarray(first-start,last-start),first-at)
      }
      return page
    }
  }
  // Two rendering passes followed by one complete read of the quantized WAV.
  // Only report 100% after the measured result passes its ceiling check.
  const rendering=meter?(p:number)=>progress?.(p*2/3):progress
  const file=await writeAudio(state.doc,new Print(wasm,{...state,doc:{...state.doc,tone:undefined}}),rendering,undefined,
    {source:'master',channels:2,depth:24,normalizeDb:ceiling},meter&&delivery?()=>measuredGain=deliveryGain(meter,delivery):undefined,tail)
  const measured=meter?await readMaster(file,p=>progress?.((2+p)/3)):undefined
  if(measured?.peakDb!==undefined&&delivery&&measured.peakDb>delivery.ceiling+.001)
    throw Error('The printed peak exceeds the selected ceiling. Choose a lower target.')
  const stats=(sound:Sound)=>{
    let power=0,max=0
    for(const pcm of sound) for(const v of pcm){power+=v*v;max=Math.max(max,Math.abs(v))}
    return {rms:Math.sqrt(power/(size*2)),max}
  }
  const a=stats(dry),b=stats(wet)
  // Match the audition windows by attenuation only. This gain never goes
  // into the downloaded WAV. Peak is a sample measurement, not a true peak.
  const rms=Math.min(a.rms,b.rms,.4*a.rms/(a.max||1),.4*b.rms/(b.max||1))
  for(const [i,sound] of [dry,wet].entries()){
    const gain=rms/([a,b][i].rms||1)
    for(const pcm of sound) for(let n=0;n<size;n++) pcm[n]*=gain
  }
  if(meter)progress?.(1)
  return {file,dry,wet,at,rms,measured,gainDb:measuredGain?20*Math.log10(measuredGain):ceiling-20*Math.log10(peak)}
}
export type MasterResult=Awaited<ReturnType<typeof masterPrint>>

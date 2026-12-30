// One analysis window roughly every 80 ms, outside the audio callback.
// Average into ~8 kHz bins, then use the first periodic YIN valley. The
// fixed comparison window avoids favouring long lags on quiet signals.
export type PitchFrame={hz:number;clarity:number}
export type Signal='Quiet'|'Unsteady'|'Clear'|'Weak match'
export function detector(rate:number,measure?:(hz:number,clarity:number)=>void) {
  const stride=Math.max(1,Math.round(rate/8000))
  const hz=rate/stride
  const max=Math.ceil(hz/30)
  const n=320
  const data=new Float64Array(n+max)
  const score=new Float64Array(max+1)
  return (samples:Float32Array)=>{
    if(samples.length<data.length*stride+1) return
    let sum=0,energy=0
    for(let i=0;i<data.length;i++){
      let v=0
      for(let j=0;j<stride;j++) v+=samples[stride*i+j]
      data[i]=v/=stride
      sum+=v
      energy+=v*v
    }
    if(!(energy-sum*sum/data.length > data.length*4e-6)) return
    let total=0
    score[0]=1
    for(let lag=1;lag<=max;lag++){
      let diff=0
      for(let i=0;i<n;i++){
        const d=data[i]-data[i+lag]
        diff+=d*d
      }
      total+=diff
      score[lag]=total?diff*lag/total:1
      const t=lag-1
      if(t<Math.floor(hz/1250) || score[t]>.13 || score[t]>=score[lag] || score[t]>score[t-1]) continue
      // Refine only the winning valley at full rate. High notes can
      // have fewer than eight downsampled points per period.
      const cost=(delay:number)=>{
        let value=0
        for(let i=0;i<n*stride;i++) value+=(samples[i]-samples[i+delay])**2
        return value
      }
      let best=t*stride,mid=cost(best)
      for(let k=(t-1)*stride;k<=(t+1)*stride;k++){
        const v=cost(k)
        if(v<mid){best=k;mid=v}
      }
      const left=cost(best-1),right=cost(best+1)
      const curvature=left+right-2*mid
      const delta=curvature>0?Math.max(-.5,Math.min(.5,(left-right)/(2*curvature))):0
      const pitch=rate/(best+delta)
      if(pitch>=30 && pitch<=1250) {
        measure?.(pitch,1-score[t])
        return pitch
      }
    }
  }
}

export function reading(hz:number,a4:number) {
  const number=69+12*Math.log2(hz/a4), nearest=Math.round(number)
  const cents=Math.round((number-nearest)*100)
  const note=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][nearest%12]+(Math.floor(nearest/12)-1)
  return {note,cents,hz,advice:Math.abs(cents)<=3?'In tune':cents<0?'Tune up':'Tune down'}
}

// The live tuner follows the uncorrected input at A4 = 440 Hz. Do not
// display a target note, hold a previous value or guess during silence.
export function voiceLabel(samples:number) {
  if(!Number.isFinite(samples) || samples<48000/950 || samples>48000/75)return '—'
  const {note,cents}=reading(48000/samples,440)
  return note+' '+(cents>0?'+':'')+cents+'¢'
}

// YIN valley depth describes periodicity, not a probability of correct pitch.
// Never carry a reading between routes or through an extended loss of signal.
export interface TunerFrame {hz?:number;held:boolean;signal:Signal}
export function tunerMeter(rate:number) {
  let prior:PitchFrame|undefined,last=-Infinity
  const detect=detector(rate,(hz,clarity)=>{prior={hz,clarity}})
  return (samples:Float32Array,now:number):TunerFrame=>{
    if(detect(samples)!==undefined&&prior){
      last=now
      return {hz:prior.hz,held:false,signal:prior.clarity>=.96?'Clear':'Weak match'}
    }
    let sum=0,power=0
    for(const x of samples) { sum+=x;power+=x*x }
    const signal=power-sum*sum/samples.length>samples.length*4e-6?'Unsteady':'Quiet'
    if(prior&&now>=last&&now-last<=320) return {hz:prior.hz,held:true,signal}
    prior=undefined
    return {held:false,signal}
  }
}

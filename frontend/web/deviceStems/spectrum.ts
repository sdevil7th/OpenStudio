import { transform } from '../fft'
export type Stereo=[Float32Array,Float32Array]

// Packed f,t,channel,real/imaginary. PyTorch's centred transform uses
// reflection around the first and last sample and a periodic window.
export function spectrum(signal:Stereo,deformer:boolean) {
  const n=deformer?4096:2048, hop=n/4, bins=n/2+1
  const length=deformer?173*1024:signal[0].length
  const time=1+Math.floor(length/hop)
  const window=Float64Array.from({length:n},(_,i)=>deformer?1/64:.5-.5*Math.cos(2*Math.PI*i/n))
  const x=new Float32Array(bins*time*4)
  const re=new Float64Array(n),im=new Float64Array(n)
  const weight=new Float64Array(length)
  for(let t=0;t<time;t++) for(let c=0;c<2;c++) {
    im.fill(0)
    for(let j=0;j<n;j++) {
      const i=t*hop-n/2+j
      const at=i<0?-i:i>=length?2*length-2-i:i
      re[j]=(signal[c][at]??0)*window[j]
      if(!c && i>=0 && i<length) weight[i]+=window[j]**2*n
    }
    transform(re,im)
    for(let f=0;f<bins;f++) {
      const k=(f*time+t)*4+2*c
      x[k]=re[f]
      x[k+1]=im[f]
    }
  }
  function inverse(y:Float32Array):Stereo {
    if(y.length!==x.length) throw Error('Unexpected spectrum size.')
    const count=signal[0].length
    const output:Stereo=[new Float32Array(count),new Float32Array(count)]
    for(let c=0;c<2;c++) for(let t=0;t<time;t++) {
      for(let f=0;f<bins;f++) {
        const k=(f*time+t)*4+2*c
        re[f]=y[k]
        im[f]=f===0 || f===bins-1?0:y[k+1]
        if(f>0 && f<n/2) { re[n-f]=re[f];im[n-f]=-im[f] }
      }
      transform(re,im,true)
      for(let j=0;j<n;j++) {
        const i=t*hop-n/2+j
        if(i>=0 && i<count) output[c][i]+=re[j]*window[j]/weight[i]
      }
    }
    return output
  }
  return {x,time,inverse}
}

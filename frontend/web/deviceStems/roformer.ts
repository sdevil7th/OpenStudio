import { spectrum, type Stereo } from './spectrum'
import type { Progress, Weights } from './weights'

interface Kernel {
  memory:WebAssembly.Memory
  spectra():number
  weights():number
  encode(band:number,features:number,time:number):void
  axis(time:number,frequency:number):void
  finish(time:number):void
  decode(band:number,features:number,time:number):void
}
const attention=['0.rotary_embed.freqs','0.norm.gamma','0.to_qkv.weight','0.to_gates.weight',
  '0.to_gates.bias','0.to_out.0.weight','1.net.0.gamma','1.net.1.weight','1.net.1.bias','1.net.4.weight','1.net.4.bias']
const analysis=['0.gamma','1.weight','1.bias']
const head=['0.weight','0.bias','2.weight','2.bias']
export async function roformer(module:WebAssembly.Module,model:Weights) {
  const instance=await WebAssembly.instantiate(module,{})
  const k=instance.exports as unknown as Kernel
  const input=new Float32Array(k.memory.buffer,k.weights(),2*1024*1024)
  const io=new Float32Array(k.memory.buffer,k.spectra(),345*516)
  async function load(prefix:string,keys:string[]) {
    let at=0
    for(const name of keys) {
      const tensor=await model.tensor(prefix+name)
      input.set(tensor,at)
      at+=tensor.length
    }
  }
  return async (signal:Stereo,progress:Progress)=>{
    const n=signal[0].length
    if(n<2048 || n>344*512 || n%512 || signal[1].length!==n) throw Error('Invalid BS-RoFormer window.')
    const {x,time,inverse}=spectrum(signal,false)
    const widths=Array.from({length:62},(_,b)=>model.layout.tensors['band_split.to_features.'+b+'.0.gamma'][1])
    let start=0
    for(const [b,size] of widths.entries()) {
      await load('band_split.to_features.'+b+'.',analysis)
      for(let i=0;i<size;i+=4) for(let t=0;t<time;t++) {
        const at=(start+i)*time+t*4
        io.set(x.subarray(at,at+4),t*size+i)
      }
      k.encode(b,size,time)
      start+=size
    }
    for(let i=0;i<24;i++) {
      progress((i+1)/36,'Separating bands')
      await load('layers.'+Math.floor(i/2)+'.'+i%2+'.layers.0.',attention)
      k.axis(time,i%2)
    }
    await load('',['final_norm.gamma'])
    k.finish(time)
    const outputs:Stereo[]=[]
    const y=new Float32Array(x.length)
    for(let h=0;h<6;h++) {
      start=0
      for(const [b,size] of widths.entries()) {
        if(!(b%8)) progress((24+2*(h+b/62))/36,'Reconstructing part '+(h+1)+' of 6')
        await load('mask_estimators.'+h+'.to_freqs.'+b+'.0.',head)
        k.decode(b,size,time)
        for(let i=0;i<size;i+=4) for(let t=0;t<time;t++) for(let c=0;c<=2;c+=2) {
          const pos=(start+i)*time+t*4+c, a=t*size+i+c
          y[pos]=x[pos]*io[a]-x[pos+1]*io[a+1]
          y[pos+1]=x[pos]*io[a+1]+x[pos+1]*io[a]
        }
        start+=size
      }
      outputs.push(inverse(y))
    }
    return outputs
  }
}

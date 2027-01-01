import {PageMixer} from '../stream/render'
import {end,RATE,type Session,type Sound} from '../session'

self.onmessage=async({data})=>{
  const {doc,original,media,originalMedia,wasm,cursor}=data
  const duration=Math.max(end(doc),end(original))
  const length=Math.min(8*RATE,duration)
  const from=Math.max(0,Math.min(cursor,duration-length))
  async function windowMix(session:Session,sources:typeof media){
    const mixer=new PageMixer(wasm,{doc:session,media:sources})
    const planes:Sound=[new Float32Array(length),new Float32Array(length)]
    let energy=0
    // Run in with previous audio so dynamics and delay states are warm.
    const stop=Math.min(end(session),from+length)
    for(let start=Math.max(0,from-RATE*2);start<stop;){
      const {left,right}=await mixer.page(start,stop)
      for(let i=Math.max(0,from-start);i<left.length;i++){
        const j=start+i-from
        planes[0][j]=left[i];planes[1][j]=right[i]
        energy+=left[i]*left[i]+right[i]*right[i]
      }
      start+=left.length
    }
    return {planes,rms:Math.sqrt(energy/(2*length))}
  }
  try{
    if(!length)throw Error('No audio')
    const dry=await windowMix(original,originalMedia??media),wet=await windowMix(doc,media)
    const target=Math.min(dry.rms,wet.rms)
    self.postMessage({dry:dry.planes,wet:wet.planes,weights:target?[target/dry.rms,target/wet.rms]:[1,1]})
  }catch{self.postMessage({error:true})}
}
